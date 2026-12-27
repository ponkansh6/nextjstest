import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CpiData } from "@/types";
import type { CpiDataStatus } from "../../server/lib/data-loader/cpiSource";

const mocks = vi.hoisted(() => ({
  loadCpiData: vi.fn(),
  loadTotalEarningData: vi.fn(),
  getCpiDataStatus: vi.fn(),
  getCpiUnavailableLabel: vi.fn(),
  toCpiView: vi.fn(),
  toEarningsView: vi.fn(),
  loadQuarterlyPublicData: vi.fn(),
  chartProps: [] as unknown[],
  suspendChart: false,
}));

vi.mock("../../server/lib/dataLoader", () => ({
  loadCpiData: mocks.loadCpiData,
  loadTotalEarningData: mocks.loadTotalEarningData,
  getCpiDataStatus: mocks.getCpiDataStatus,
}));

vi.mock("../../server/lib/view-models/dashboard", () => ({
  toCpiView: mocks.toCpiView,
  toEarningsView: mocks.toEarningsView,
}));

vi.mock("../../server/lib/view-models/quarterlyProjection", () => ({
  loadQuarterlyPublicData: mocks.loadQuarterlyPublicData,
}));

vi.mock("@/lib/chartInfoContent", () => ({
  getCpiUnavailableLabel: mocks.getCpiUnavailableLabel,
}));

vi.mock("../../src/app/components/CpiChart", () => ({
  default: (props: unknown) => {
    if (mocks.suspendChart) throw new Promise(() => undefined);
    mocks.chartProps.push(props);
    return <div data-testid="cpi-chart">chart</div>;
  },
}));

import Page from "../../src/app/page";

const cpiRows = [
  {
    年月: "2025年1月",
    総合: 100,
    生鮮食品を除く総合: 100,
    持家の帰属家賃を除く総合: 100,
    "消費支出（参考）": null,
    "CPI総合(参考)": 100,
  },
] satisfies CpiData[];

const quarterlyData = {
  nominal: [{ 年月: "2025Q1", 年: 2025, quarter: 1, label: "2025Q1" }],
  real: [{ 年月: "2025Q1", 年: 2025, quarter: 1, label: "2025Q1" }],
  maxCpiDate: { year: 2025, month: 1 },
};

const chartProps = () => mocks.chartProps.at(-1) as Record<string, unknown>;

function setLoaderState({
  cpiStatus = { baseYear: 2025, pair: "2025", valid: true },
  consumptionRows = cpiRows,
  cpiView = [{ 年月: "2025年1月", 総合: 100 }],
}: {
  cpiStatus?: CpiDataStatus;
  // The runtime loader adds a measurement sidecar to the public numeric row;
  // the page intentionally reads that additive metadata without exposing it
  // through the CpiData index signature.
  consumptionRows?: unknown[];
  cpiView?: Array<Record<string, string | number | null>>;
} = {}) {
  mocks.loadCpiData.mockResolvedValue(cpiRows);
  mocks.loadTotalEarningData.mockResolvedValue(consumptionRows);
  mocks.getCpiDataStatus.mockResolvedValue(cpiStatus);
  mocks.toCpiView.mockReturnValue(cpiView);
  mocks.toEarningsView.mockReturnValue([{ 年月: "2025年1月", 総合: 100 }]);
  mocks.loadQuarterlyPublicData.mockResolvedValue(quarterlyData);
}

describe("home page public status and rendering branches", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.chartProps.length = 0;
    mocks.suspendChart = false;
    vi.stubEnv("NODE_ENV", "production");
    setLoaderState();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  it("passes the official 2025 CPI, valid CTI, comparison status and projections to the chart", async () => {
    setLoaderState({
      consumptionRows: [
        {
          ...cpiRows[0],
          measurements: {
            "消費(総合)": {
              source: "official CTI comparison",
              seriesStatus: "valid",
              seriesReason: null,
            },
          },
        },
      ],
    });

    render(await Page());

    expect(screen.getByRole("heading", { name: "物価・賃金・消費の推移" })).toBeTruthy();
    expect(
      screen.getByText(
        "2025年を100とした指数として表示しています。凡例で表示系列を切り替え可能です。",
      ),
    ).toBeTruthy();
    expect(screen.getByTestId("cpi-chart")).toBeTruthy();
    expect(mocks.toCpiView).toHaveBeenCalledWith(
      cpiRows,
      expect.arrayContaining(["総合", "生鮮食品を除く総合", "住居"]),
    );
    expect(mocks.toEarningsView).toHaveBeenCalledWith(
      expect.any(Array),
      expect.arrayContaining(["年月", "総合", "CTIミクロ基本系列（名目・原数値）"]),
    );
    expect(chartProps()).toEqual(
      expect.objectContaining({
        data: [{ 年月: "2025年1月", 総合: 100 }],
        quarterlyNominalData: quarterlyData.nominal,
        quarterlyRealData: quarterlyData.real,
        maxCpiDate: quarterlyData.maxCpiDate,
        cpiInfoState: {
          baseYear: 2025,
          sourceMode: "official-long",
          label: "2025年基準の公式接続指数",
        },
        consumptionSeriesState: { status: "valid", reason: null },
      }),
    );
  });

  it("uses the 2025 official CPI label and missing comparison state", async () => {
    setLoaderState({
      cpiStatus: { baseYear: 2025, pair: "2025", valid: true },
      consumptionRows: [{ ...cpiRows[0] }],
    });

    render(await Page());

    expect(screen.getByTestId("cpi-chart")).toBeTruthy();
    expect(chartProps().cpiInfoState).toEqual({
      baseYear: 2025,
      sourceMode: "official-long",
      label: "2025年基準の公式接続指数",
    });
    expect(chartProps().consumptionSeriesState).toEqual({ status: "invalid", reason: null });
  });

  it("keeps the server-rendered heading while the chart is suspended", async () => {
    mocks.suspendChart = true;

    render(await Page());

    expect(screen.getByRole("heading", { name: "物価・賃金・消費の推移" })).toBeTruthy();
    expect(screen.queryByTestId("cpi-chart")).toBeNull();
  });

  it("uses the generic CPI fallback when the unavailable label is missing", async () => {
    mocks.getCpiUnavailableLabel.mockReturnValue(undefined);
    setLoaderState({
      cpiStatus: { baseYear: null, pair: null, valid: false },
    });

    render(await Page());

    expect(screen.getByText("CPIデータは現在利用できません。")).toBeTruthy();
  });

  it("uses the generic CPI fallback in the error state when the unavailable label is missing", async () => {
    mocks.getCpiUnavailableLabel.mockReturnValue(undefined);
    setLoaderState({
      cpiStatus: { baseYear: null, pair: null, valid: false },
      cpiView: [],
    });

    render(await Page());

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getAllByText("CPIデータは現在利用できません。")).toHaveLength(1);
  });

  it("preserves explicit comparison validation reasons", async () => {
    setLoaderState({
      consumptionRows: [
        { ...cpiRows[0] },
        {
          ...cpiRows[0],
          measurements: {
            "消費(総合)": {
              source: "comparison validation source",
              seriesStatus: "invalid",
              seriesReason: "comparison series failed validation",
            },
          },
        },
        {
          ...cpiRows[0],
          measurements: {
            "消費(総合)": {
              source: "later valid source",
              seriesStatus: "valid",
              seriesReason: null,
            },
          },
        },
      ],
    });

    render(await Page());

    expect(chartProps().consumptionSeriesState).toEqual({
      status: "invalid",
      reason: "comparison series failed validation",
    });
  });

  it("uses the documented comparison source when valid-series metadata omits provenance", async () => {
    setLoaderState({
      consumptionRows: [
        {
          ...cpiRows[0],
          measurements: {
            "消費(総合)": { seriesStatus: "valid", seriesReason: null },
          },
        },
      ],
    });

    render(await Page());
  });

  it("renders the CPI unavailable empty-data message in production", async () => {
    setLoaderState({
      cpiStatus: { baseYear: null, pair: null, valid: false, reason: "cpi_fail_closed" },
      cpiView: [],
    });

    render(await Page());

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getAllByText("CPIデータは現在利用できません。")).toHaveLength(1);
    expect(
      screen.getByText(
        "CPIデータが配布版に含まれていません。担当者にデータ更新と再ビルド・再デプロイを依頼してください。",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "再読み込み" })).toBeNull();
    expect(screen.queryByText(/data\/source\/cpi_data2025_long\.csv/)).toBeNull();
    expect(screen.queryByTestId("cpi-chart")).toBeNull();
  });

  it("uses the default unavailable label when the CPI status has no reason", async () => {
    setLoaderState({
      cpiStatus: { baseYear: null, pair: null, valid: false },
      cpiView: [],
    });

    render(await Page());

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getAllByText("CPIデータは現在利用できません。")).toHaveLength(1);
    expect(
      screen.getByText(
        "CPIデータが配布版に含まれていません。担当者にデータ更新と再ビルド・再デプロイを依頼してください。",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "再読み込み" })).toBeNull();
  });

  it("shows the development diagnostic when CPI is unavailable", async () => {
    vi.stubEnv("NODE_ENV", "development");
    setLoaderState({
      cpiStatus: { baseYear: null, pair: null, valid: false, reason: "cpi_fail_closed" },
      cpiView: [],
    });

    render(await Page());

    expect(screen.getByText(/data\/source\/cpi_data2025_long\.csv/)).toBeTruthy();
  });

  it("uses the ordinary empty-data error for an available CPI base year", async () => {
    setLoaderState({
      cpiStatus: { baseYear: 2025, pair: "2025", valid: true },
      cpiView: [],
    });

    render(await Page());

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(
      screen.getByText("CPIデータは利用できますが、表示できるデータがありません。"),
    ).toBeTruthy();
    expect(screen.getByText("データソースに表示対象の値があるか確認してください。")).toBeTruthy();
  });

  it("propagates a loader failure instead of presenting a misleading empty-data state", async () => {
    mocks.loadCpiData.mockRejectedValue(new Error("CPI loader failed"));

    await expect(Page()).rejects.toThrow("CPI loader failed");
  });
});
