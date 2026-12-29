"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Pie,
  PieChart,
  XAxis,
} from "recharts";
import { RefreshCw, TrendingDown, TrendingUp, Minus } from "lucide-react";
import api from "@/lib/api";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";

interface ForecastPoint {
  date: string;
  predicted_grievances: number;
  upper_bound: number;
  lower_bound: number;
}

interface HotspotTrend {
  location: string;
  recent_count: number;
  prior_count: number;
  delta: number;
  trend: string;
  categories: string[];
}

const forecastChartConfig = {
  predicted_grievances: { label: "Predicted", color: "#154D3E" },
  upper_bound: { label: "Upper Bound", color: "#3B556E" },
} satisfies ChartConfig;

const categoryChartConfig = {
  count: { label: "Complaints", color: "#154D3E" },
} satisfies ChartConfig;

const statusPieConfig = {
  value: { label: "Tickets" },
  Pending: { label: "Pending", color: "#3B556E" },
  InProgress: { label: "In Progress", color: "#B45309" },
  Resolved: { label: "Resolved", color: "#154D3E" },
} satisfies ChartConfig;

export default function AdminAnalyticsPanel({
  pendingCount = 0,
  inProgressCount = 0,
  resolvedCount = 0,
}: {
  pendingCount?: number;
  inProgressCount?: number;
  resolvedCount?: number;
  totalCount?: number;
}) {
  const [selectedCategory, setSelectedCategory] = useState("Water Supply");
  const [forecastData, setForecastData] = useState<ForecastPoint[]>([]);
  const [topCategories, setTopCategories] = useState<{ category: string; count: number }[]>([]);
  const [dailyAvg, setDailyAvg] = useState(0);
  const [historicalTotal, setHistoricalTotal] = useState(0);
  const [trends, setTrends] = useState<HotspotTrend[]>([]);
  const [loading, setLoading] = useState(false);
  const [retraining, setRetraining] = useState(false);
  const [retrainMsg, setRetrainMsg] = useState("");

  const loadAnalytics = useCallback(async (category: string) => {
    setLoading(true);
    try {
      const [forecastRes, trendRes] = await Promise.allSettled([
        api.get(`/analytics/forecast/${encodeURIComponent(category)}`),
        api.get("/analytics/hotspots/trends?limit=6"),
      ]);

      if (forecastRes.status === "fulfilled") {
        const data = forecastRes.value.data;
        const rawPoints = (data.forecast || []) as Array<{
          date: string;
          predicted_grievances?: number;
          predicted_count?: number;
          lower_bound?: number;
          upper_bound?: number;
        }>;
        setForecastData(
          rawPoints.map((pt) => ({
            date: pt.date,
            predicted_grievances: pt.predicted_grievances ?? pt.predicted_count ?? 0,
            lower_bound: pt.lower_bound ?? 0,
            upper_bound: pt.upper_bound ?? 0,
          }))
        );
        setDailyAvg(data.daily_average ?? 0);
        setHistoricalTotal(data.total_historical ?? 0);

        const catsObj = data.top_categories || {};
        setTopCategories(
          Object.entries(catsObj).map(([cat, count]) => ({
            category: cat,
            count: Number(count),
          }))
        );
      } else {
        setForecastData([]);
      }

      if (trendRes.status === "fulfilled" && Array.isArray(trendRes.value.data)) {
        setTrends(trendRes.value.data);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        void loadAnalytics(selectedCategory);
      }
    });
    return () => {
      active = false;
    };
  }, [selectedCategory, loadAnalytics]);

  const handleRetrain = async () => {
    setRetraining(true);
    setRetrainMsg("");
    try {
      const res = await api.post("/analytics/retrain");
      setRetrainMsg(res.data?.message || "Baseline refreshed.");
      await loadAnalytics(selectedCategory);
    } catch {
      setRetrainMsg("Failed to refresh forecast baseline.");
    } finally {
      setRetraining(false);
    }
  };

  const pieData = [
    { status: "Pending", value: pendingCount, fill: "var(--color-Pending)" },
    { status: "InProgress", value: inProgressCount, fill: "var(--color-InProgress)" },
    { status: "Resolved", value: resolvedCount, fill: "var(--color-Resolved)" },
  ].filter((d) => d.value > 0);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8 border border-[#DCD9D0] bg-white rounded-[4px] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#DCD9D0] pb-4">
            <div>
              <h3 className="font-serif text-xl font-medium text-[#14171A]">
                7-Day Volume Forecast
              </h3>
              <p className="text-xs text-[#525860] mt-0.5">
                Projected daily inflow across{" "}
                <span className="font-mono font-semibold text-[#14171A]">{historicalTotal}</span>{" "}
                records (avg <span className="font-mono font-semibold text-[#14171A]">{dailyAvg}/day</span>)
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                aria-label="Select forecast category"
                className="h-8 rounded-[4px] border border-[#CBC7BC] bg-[#FAF9F6] px-2.5 text-xs font-medium text-[#14171A] focus:border-[#154D3E] focus:outline-none"
              >
                <option value="Water Supply">Water Supply</option>
                <option value="Infrastructure">Infrastructure</option>
                <option value="Electricity">Electricity</option>
                <option value="Sanitation">Sanitation</option>
                <option value="Medical">Medical</option>
              </select>
              <button
                type="button"
                onClick={handleRetrain}
                disabled={retraining}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[4px] border border-[#CBC7BC] bg-white hover:bg-[#ECEAE3] text-xs font-medium text-[#14171A] cursor-pointer"
              >
                <RefreshCw className={`size-3.5 ${retraining ? "animate-spin" : ""}`} />
                {retraining ? "Refreshing..." : "Retrain"}
              </button>
            </div>
          </div>

          {retrainMsg && (
            <div className="rounded-[4px] border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-xs text-[#065F46]">
              {retrainMsg}
            </div>
          )}

          {loading ? (
            <div
              className="h-[210px] sm:h-[260px] animate-pulse rounded-[4px] bg-[#FAF9F6] border border-[#E2DED5]"
              aria-label="Loading forecast chart"
            />
          ) : forecastData.length > 0 ? (
            <ChartContainer config={forecastChartConfig} className="h-[210px] sm:h-[260px] w-full">
              <AreaChart accessibilityLayer data={forecastData}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#DCD9D0" />
                <XAxis
                  dataKey="date"
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  tickFormatter={(v) =>
                    new Date(v).toLocaleDateString(undefined, { month: "short", day: "numeric" })
                  }
                />
                <ChartTooltip cursor={false} content={<ChartTooltipContent />} />
                <Area
                  dataKey="upper_bound"
                  type="monotone"
                  fill="var(--color-upper_bound)"
                  fillOpacity={0.08}
                  stroke="var(--color-upper_bound)"
                  strokeWidth={1.2}
                  strokeDasharray="4 4"
                />
                <Area
                  dataKey="predicted_grievances"
                  type="monotone"
                  fill="var(--color-predicted_grievances)"
                  fillOpacity={0.14}
                  stroke="var(--color-predicted_grievances)"
                  strokeWidth={2}
                />
              </AreaChart>
            </ChartContainer>
          ) : (
            <div className="h-[210px] sm:h-[260px] flex flex-col items-center justify-center gap-2 text-xs text-[#525860]">
              <p>No forecast points returned for this category.</p>
              <button
                type="button"
                onClick={handleRetrain}
                className="h-8 px-3 rounded-[4px] border border-[#CBC7BC] bg-[#FAF9F6] text-xs font-semibold text-[#14171A] hover:bg-[#ECEAE3] cursor-pointer"
              >
                Recalibrate Forecast
              </button>
            </div>
          )}
        </div>

        <div className="lg:col-span-4 border border-[#DCD9D0] bg-white rounded-[4px] p-5 flex flex-col justify-between">
          <div className="border-b border-[#DCD9D0] pb-4">
            <h3 className="font-serif text-xl font-medium text-[#14171A]">Queue Breakdown</h3>
            <p className="text-xs text-[#525860] mt-0.5">Live ticket distribution by stage</p>
          </div>
          {loading ? (
            <div className="mx-auto aspect-square max-h-[250px] w-full animate-pulse rounded-full bg-[#FAF9F6] border border-[#E2DED5]" />
          ) : pieData.length > 0 ? (
            <ChartContainer config={statusPieConfig} className="mx-auto aspect-square max-h-[250px] w-full">
              <PieChart>
                <ChartTooltip content={<ChartTooltipContent nameKey="status" hideLabel />} />
                <Pie data={pieData} innerRadius={44} dataKey="value" nameKey="status" paddingAngle={2}>
                  <LabelList
                    dataKey="value"
                    stroke="none"
                    fontSize={12}
                    fontWeight={600}
                    fill="#ffffff"
                    formatter={(value) => String(value ?? "")}
                  />
                </Pie>
              </PieChart>
            </ChartContainer>
          ) : (
            <div className="min-h-[250px] flex items-center justify-center text-xs text-[#525860]">
              No ticket data loaded yet.
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 border border-[#DCD9D0] bg-white rounded-[4px] p-5 space-y-4">
          <div className="border-b border-[#DCD9D0] pb-3">
            <h3 className="font-serif text-xl font-medium text-[#14171A]">Top Categories</h3>
            <p className="text-xs text-[#525860] mt-0.5">Reported volume across active departments</p>
          </div>
          {loading ? (
            <div className="h-[200px] sm:h-[230px] animate-pulse rounded-[4px] bg-[#FAF9F6] border border-[#E2DED5]" />
          ) : topCategories.length > 0 ? (
            <ChartContainer config={categoryChartConfig} className="h-[200px] sm:h-[230px] w-full">
              <BarChart accessibilityLayer data={topCategories}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#DCD9D0" />
                <XAxis dataKey="category" tickLine={false} tickMargin={8} axisLine={false} />
                <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="dashed" hideLabel />} />
                <Bar dataKey="count" fill="var(--color-count)" radius={3} />
              </BarChart>
            </ChartContainer>
          ) : (
            <div className="h-[200px] sm:h-[230px] flex items-center justify-center text-xs text-[#525860]">
              No category distribution yet.
            </div>
          )}
        </div>

        <div className="lg:col-span-5 border border-[#DCD9D0] bg-white rounded-[4px] p-5 space-y-4">
          <div className="border-b border-[#DCD9D0] pb-3">
            <h3 className="font-serif text-xl font-medium text-[#14171A]">7-Day Locality Trends</h3>
            <p className="text-xs text-[#525860] mt-0.5">Recent vs. prior 7-day delta</p>
          </div>
          {trends.length > 0 ? (
            <div className="divide-y divide-[#DCD9D0] border border-[#DCD9D0] rounded-[4px]">
              {trends.map((tr, idx) => (
                <div key={idx} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#14171A] truncate">{tr.location}</p>
                    <p className="text-[#525860] truncate">{tr.categories.join(", ")}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-[#14171A]">{tr.recent_count}</span>
                    <span
                      className={`inline-flex items-center gap-1 font-mono text-[11px] px-2 py-0.5 rounded-[4px] border ${
                        tr.trend === "Rising"
                          ? "border-[#FECDD3] bg-[#FFE4E6] text-[#9F1239]"
                          : tr.trend === "Declining"
                          ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                          : "border-[#DCD9D0] bg-[#FAF9F6] text-[#525860]"
                      }`}
                    >
                      {tr.trend === "Rising" ? (
                        <TrendingUp className="size-3" />
                      ) : tr.trend === "Declining" ? (
                        <TrendingDown className="size-3" />
                      ) : (
                        <Minus className="size-3" />
                      )}
                      {tr.trend}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#525860] py-12 text-center">No locality trend deltas yet.</p>
          )}
        </div>
      </div>
    </div>
  );
}
