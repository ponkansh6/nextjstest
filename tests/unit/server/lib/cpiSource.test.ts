import { beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import { createHash } from "node:crypto";
import {
  buildCpiSourceCandidates,
  selectCpiPair,
  validate2025Metadata,
} from "../../../../server/lib/data-loader/cpiSource";
import { getCpiDataStatus } from "../../../../server/lib/data-loader/cpi";
import { loadCpiData } from "../../../../server/lib/dataLoader";

vi.mock("node:fs", () => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
}));

function build2025Fixture(monthlyRows = 679) {
  const series = ["総合", ...Array.from({ length: 77 }, (_, index) => `系列${index + 1}`)];
  const rows = ["年月," + series.join(",")];
  for (let offset = 0; offset < monthlyRows; offset += 1) {
    const date = new Date(Date.UTC(1970, offset, 1));
    rows.push(
      `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月,${series.map(() => "100").join(",")}`,
    );
  }
  const csv = rows.join("\n");
  return {
    csv,
    contribution: `類・品目,${series.join(",")}\nウエイト(2025年指数以降),10000,${series
      .slice(1)
      .map(() => "100")
      .join(",")}`,
    metadata: JSON.stringify({
      status: "ready",
      baseYear: 2025,
      indexFile: "cpi_data2025_long.csv",
      contributionFile: "contribution2025.csv",
      csvSha256: createHash("sha256").update(csv).digest("hex"),
      period: {
        start: "1970年1月",
        end: (() => {
          const date = new Date(Date.UTC(1970, monthlyRows - 1, 1));
          return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月`;
        })(),
        monthlyRows,
      },
      seriesCount: 78,
    }),
  };
}

describe("cpiSource boundary", () => {
  beforeEach(() => vi.resetAllMocks());

  it("builds only the 2025 candidate", () => {
    const source = buildCpiSourceCandidates();

    expect(
      source.pairs.map(({ pair, mainPath, contributionPath }) => [
        pair,
        mainPath,
        contributionPath,
      ]),
    ).toEqual([
      [
        "2025",
        expect.stringContaining("cpi_data2025_long.csv"),
        expect.stringContaining("contribution2025.csv"),
      ],
    ]);
    expect(source.metadata).toContain("cpi_data2025_long.metadata.json");
  });

  it.each([
    ["missing", undefined],
    ["invalid", "not json"],
  ])("rejects %s 2025 metadata", (_label, content) => {
    (fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(content !== undefined);
    (fs.readFileSync as ReturnType<typeof vi.fn>).mockReturnValue(content);

    expect(validate2025Metadata("metadata.json")).toEqual(
      content === undefined ? "missing 2025 metadata" : "invalid 2025 metadata",
    );
  });

  it.each([679, 680])("selects a valid %i-month 2025 pair", (monthlyRows) => {
    const fixture = build2025Fixture(monthlyRows);
    (fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);
    (fs.readFileSync as ReturnType<typeof vi.fn>).mockImplementation((filePath: string) => {
      if (filePath.includes("cpi_data2025_long.csv")) return fixture.csv;
      if (filePath.includes("contribution2025.csv")) return fixture.contribution;
      return fixture.metadata;
    });

    expect(selectCpiPair()).toMatchObject({ pair: { pair: "2025", baseYear: 2025 } });
    expect(fs.readFileSync).not.toHaveBeenCalledWith(
      expect.stringContaining("cpi_data.csv"),
      "utf8",
    );
  });

  it.each([678, 682])(
    "accepts coherent %i-month metadata across publication dates",
    (monthlyRows) => {
      const fixture = build2025Fixture(monthlyRows);
      (fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);
      (fs.readFileSync as ReturnType<typeof vi.fn>).mockReturnValue(fixture.metadata);

      expect(validate2025Metadata("metadata.json")).toMatchObject({
        period: { monthlyRows },
      });
    },
  );

  it.each([
    ["previous 679-month baseline", 679],
    ["refreshed 680-month coverage", 680],
  ])("accepts %s metadata", (_label, monthlyRows) => {
    const fixture = build2025Fixture(monthlyRows);
    (fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);
    (fs.readFileSync as ReturnType<typeof vi.fn>).mockReturnValue(fixture.metadata);

    expect(validate2025Metadata("metadata.json")).toMatchObject({
      period: { monthlyRows },
    });
  });

  it.each([
    [
      "a missing start month",
      { period: { end: "2026年8月", monthlyRows: 680 } },
      "2025 metadata period mismatch",
    ],
    [
      "a missing end month",
      { period: { start: "1970年1月", monthlyRows: 680 } },
      "2025 metadata period mismatch",
    ],
    [
      "a malformed end month",
      { period: { start: "1970年1月", end: "2026年8月x", monthlyRows: 680 } },
      "2025 metadata period mismatch",
    ],
    [
      "a count inconsistent with declared coverage",
      { period: { start: "1970年1月", end: "2026年8月", monthlyRows: 679 } },
      "2025 metadata monthlyRows mismatch",
    ],
  ])("rejects metadata with %s", (_label, override, expectedError) => {
    const fixture = build2025Fixture();
    const metadata = { ...JSON.parse(fixture.metadata), ...override };
    (fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);
    (fs.readFileSync as ReturnType<typeof vi.fn>).mockReturnValue(JSON.stringify(metadata));

    expect(validate2025Metadata("metadata.json")).toBe(expectedError);
  });

  it.each([
    ["a gap", (csv: string) => csv.replace("2026年6月,", "2026年8月,")],
    ["a replayed month", (csv: string) => csv.replace("2026年6月,", "2026年5月,")],
  ])("rejects a CPI CSV containing %s despite matching metadata hash", (_label, alterCsv) => {
    const fixture = build2025Fixture();
    const csv = alterCsv(fixture.csv);
    const metadata = JSON.stringify({
      ...JSON.parse(fixture.metadata),
      csvSha256: createHash("sha256").update(csv).digest("hex"),
    });
    (fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);
    (fs.readFileSync as ReturnType<typeof vi.fn>).mockImplementation((filePath: string) => {
      if (filePath.includes("cpi_data2025_long.csv")) return csv;
      if (filePath.includes("contribution2025.csv")) return fixture.contribution;
      return metadata;
    });

    expect(selectCpiPair()).toMatchObject({ valid: false, reason: "cpi_period_invalid" });
  });

  it("fails closed when the canonical CPI bytes do not match the reviewed SHA-256", () => {
    const fixture = build2025Fixture();
    const csv = `${fixture.csv}\n`;
    (fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);
    (fs.readFileSync as ReturnType<typeof vi.fn>).mockImplementation((filePath: string) => {
      if (filePath.includes("cpi_data2025_long.csv")) return csv;
      if (filePath.includes("contribution2025.csv")) return fixture.contribution;
      return fixture.metadata;
    });

    expect(selectCpiPair()).toMatchObject({ valid: false, reason: "cpi_hash_mismatch" });
  });

  it("fails closed when the 2025 pair is invalid", () => {
    (fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);
    (fs.readFileSync as ReturnType<typeof vi.fn>).mockImplementation((filePath: string) => {
      if (filePath.includes("cpi_data2025_long.metadata.json")) return "invalid";
      if (filePath.includes("contribution2025.csv"))
        return "類・品目,総合\nウエイト(2025年指数以降),10000";
      return "年月,総合\n2025年1月,100";
    });

    expect(selectCpiPair()).toMatchObject({
      baseYear: null,
      pair: null,
      valid: false,
      reason: "cpi_metadata_invalid",
    });
  });

  it("fails closed when both pairs are invalid", () => {
    (fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);
    (fs.readFileSync as ReturnType<typeof vi.fn>).mockReturnValue("invalid");

    expect(selectCpiPair()).toMatchObject({ baseYear: null, pair: null, valid: false });
  });

  const cpiReasonCases: [string, (csv: string) => string, string][] = [
    ["schema", (csv: string) => csv.slice(0, csv.lastIndexOf("\n")), "cpi_schema_invalid"],
    ["period", (csv: string) => csv.replace("1970年1月", "1970年2月"), "cpi_period_invalid"],
    [
      "value",
      (csv: string) =>
        csv.replace(/(2025年\d+月,)100(?=,)/g, (_match, month: string) => `${month}101`),
      "cpi_value_invalid",
    ],
  ];

  it.each(cpiReasonCases)("classifies invalid 2025 %s values", (_label, alterCsv, reason) => {
    const baseFixture = build2025Fixture();
    const csv = alterCsv(baseFixture.csv);
    const fixture = {
      ...baseFixture,
      csv,
      metadata: JSON.stringify({
        ...JSON.parse(baseFixture.metadata),
        csvSha256: createHash("sha256").update(csv).digest("hex"),
      }),
    };
    (fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);
    (fs.readFileSync as ReturnType<typeof vi.fn>).mockImplementation((filePath: string) => {
      if (filePath.includes("cpi_data2025_long.csv")) return fixture.csv;
      if (filePath.includes("contribution2025.csv")) return fixture.contribution;
      return fixture.metadata;
    });

    expect(selectCpiPair()).toMatchObject({ valid: false, reason });
  });

  it("fails closed for unclassified 2025 metadata validation errors", () => {
    const fixture = build2025Fixture();
    const metadata = JSON.parse(fixture.metadata);
    metadata.seriesCount = 77;
    (fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);
    (fs.readFileSync as ReturnType<typeof vi.fn>).mockImplementation((filePath: string) => {
      if (filePath.includes("cpi_data2025_long.csv")) return fixture.csv;
      if (filePath.includes("contribution2025.csv")) return fixture.contribution;
      return JSON.stringify(metadata);
    });

    expect(selectCpiPair()).toMatchObject({ valid: false, reason: "cpi_fail_closed" });
  });

  it("keeps the public CPI loader and status aligned for a valid 2025 source", async () => {
    const fixture = build2025Fixture();
    (fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);
    (fs.readFileSync as ReturnType<typeof vi.fn>).mockImplementation((filePath: string) => {
      if (filePath.includes("cpi_data2025_long.csv")) return fixture.csv;
      if (filePath.includes("contribution2025.csv")) return fixture.contribution;
      return fixture.metadata;
    });

    const [data, status] = await Promise.all([loadCpiData(), getCpiDataStatus()]);

    expect(data).not.toEqual([]);
    expect(status).toMatchObject({ baseYear: 2025, pair: "2025", valid: true });
  });

  it("keeps the public CPI loader and status aligned when the 2025 source is invalid", async () => {
    (fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);
    (fs.readFileSync as ReturnType<typeof vi.fn>).mockImplementation((filePath: string) => {
      if (filePath.includes("cpi_data2025_long.metadata.json")) return "invalid";
      if (filePath.includes("contribution2025.csv"))
        return "類・品目,総合\nウエイト(2025年指数以降),10000";
      return "年月,総合\n2025年1月,100";
    });

    const [data, status] = await Promise.all([loadCpiData(), getCpiDataStatus()]);

    expect(data).toEqual([]);
    expect(status).toMatchObject({
      baseYear: null,
      pair: null,
      valid: false,
      reason: "cpi_metadata_invalid",
    });
  });

  it("returns empty public CPI data with an invalid status when neither source is valid", async () => {
    (fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);
    (fs.readFileSync as ReturnType<typeof vi.fn>).mockReturnValue("invalid");

    const [data, status] = await Promise.all([loadCpiData(), getCpiDataStatus()]);

    expect(data).toEqual([]);
    expect(status).toMatchObject({ baseYear: null, pair: null, valid: false });
  });
});
