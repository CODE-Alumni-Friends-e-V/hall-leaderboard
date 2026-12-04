import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { METRIC_COLUMNS } from "./metrics";
import { dailyMetrics } from "./schema";

describe("METRIC_COLUMNS", () => {
  it("lists exactly the numeric metric columns of daily_metrics, so a new column cannot be forgotten", () => {
    const numeric = Object.entries(getTableColumns(dailyMetrics))
      .filter(([, col]) => col.columnType === "PgInteger" || col.columnType === "PgReal")
      .map(([key]) => key)
      .sort();
    expect([...METRIC_COLUMNS].sort()).toEqual(numeric);
  });

  it("holds no key twice", () => {
    expect(new Set(METRIC_COLUMNS).size).toBe(METRIC_COLUMNS.length);
  });
});
