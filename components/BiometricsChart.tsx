"use client";

import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Cell,
} from "recharts";
import { Activity } from "lucide-react";
import { BiometricPoint, ThemeMode } from "@/types/chat";

interface BiometricsChartProps {
  biometrics: BiometricPoint[];
  theme: ThemeMode;
}

export default function BiometricsChart({
  biometrics,
  theme,
}: BiometricsChartProps) {
  if (!biometrics || biometrics.length === 0) return null;

  const isDark = theme === "dark";

  const getBarColor = (status?: string) => {
    if (status === "high") return "#e11d48";
    if (status === "low") return "#f59e0b";
    return isDark ? "#38bdf8" : "#2563eb";
  };

  return (
    <div
      className={`mt-4 rounded-2xl border p-4 transition-all duration-300 ease-in-out ${
        isDark
          ? "bg-[#0B1021]/90 border-white/10 text-slate-100"
          : "bg-slate-50/90 border-slate-200 text-slate-800"
      }`}
    >
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <Activity
            className={`w-4 h-4 ${isDark ? "text-rose-500" : "text-blue-600"}`}
          />
          <h4 className="text-xs font-semibold uppercase tracking-wider opacity-80">
            Detected Biometrics Overview
          </h4>
        </div>
        <div className="flex items-center gap-3 text-[11px] opacity-75">
          <span className="flex items-center gap-1">
            <span
              className="w-2 h-2 rounded-full"
              style={{ backgroundColor: isDark ? "#38bdf8" : "#2563eb" }}
            />
            Normal
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-rose-600" />
            High
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-amber-500" />
            Low
          </span>
        </div>
      </div>

      <div className="h-52 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={biometrics}
            margin={{ top: 8, right: 12, left: -12, bottom: 4 }}
          >
            <CartesianGrid
              strokeDasharray="3 3"
              stroke={isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)"}
            />
            <XAxis
              dataKey="name"
              tick={{
                fill: isDark ? "#cbd5e1" : "#475569",
                fontSize: 11,
              }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tick={{
                fill: isDark ? "#94a3b8" : "#64748b",
                fontSize: 11,
              }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              cursor={{
                fill: isDark
                  ? "rgba(255,255,255,0.04)"
                  : "rgba(37,99,235,0.05)",
              }}
              contentStyle={{
                backgroundColor: isDark ? "#000000" : "#ffffff",
                borderColor: isDark ? "rgba(255,255,255,0.15)" : "#e2e8f0",
                borderRadius: "12px",
                fontSize: "12px",
                color: isDark ? "#f8fafc" : "#0f172a",
              }}
              formatter={(value, _name, props) => {
                const payload = props?.payload as BiometricPoint | undefined;
                const unit = payload?.unit ? ` ${payload.unit}` : "";
                const ref =
                  payload?.referenceMin !== undefined &&
                  payload?.referenceMax !== undefined
                    ? ` (Ref: ${payload.referenceMin}-${payload.referenceMax}${unit})`
                    : "";
                return [`${value}${unit}${ref}`, payload?.name ?? "Value"];
              }}
            />
            <Bar dataKey="value" radius={[8, 8, 0, 0]} maxBarSize={44}>
              {biometrics.map((entry, idx) => (
                <Cell
                  key={`${entry.name}-${idx}`}
                  fill={getBarColor(entry.status)}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
