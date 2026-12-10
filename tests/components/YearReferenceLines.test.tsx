import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("recharts", () => ({
  ReferenceLine: ({
    x,
    stroke,
    strokeDasharray,
    strokeWidth,
    strokeOpacity,
    style,
  }: {
    x: string;
    stroke: string;
    strokeDasharray: string;
    strokeWidth: number;
    strokeOpacity: number;
    style: React.CSSProperties;
  }) => (
    <div
      data-testid="year-reference-line"
      data-x={x}
      data-stroke={stroke}
      data-stroke-dasharray={strokeDasharray}
      data-stroke-width={strokeWidth}
      data-stroke-opacity={strokeOpacity}
      style={style}
    />
  ),
}));

import { YearReferenceLines } from "@/app/components/charts/YearReferenceLines";
import type { CpiData } from "@/types";

const row = (年月: string): CpiData => ({
  年月,
  総合: 100,
  生鮮食品を除く総合: 100,
  持家の帰属家賃を除く総合: 100,
  "消費支出（参考）": null,
  "CPI総合(参考)": null,
});

describe("YearReferenceLines", () => {
  it("renders reference lines only for milestone January rows with chart styling", () => {
    render(
      <YearReferenceLines
        data={[
          row("2010年1月"),
          row("2015年1月"),
          row("2020年1月"),
          row("2025年1月"),
          row("2024年1月"),
          row("2020年2月"),
          row("not-a-date"),
        ]}
        stroke="#abc123"
      />,
    );

    const lines = screen.getAllByTestId("year-reference-line");
    expect(lines.map((line) => line.getAttribute("data-x"))).toEqual([
      "2010年1月",
      "2015年1月",
      "2020年1月",
      "2025年1月",
    ]);
    for (const line of lines) {
      expect(line.getAttribute("data-stroke")).toBe("#abc123");
      expect(line.getAttribute("data-stroke-dasharray")).toBe("3 3");
      expect(line.getAttribute("data-stroke-width")).toBe("1");
      expect(line.getAttribute("data-stroke-opacity")).toBe("0.2");
      expect((line as HTMLElement).style.pointerEvents).toBe("none");
    }
  });
});
