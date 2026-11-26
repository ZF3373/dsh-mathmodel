"""示例求解脚本：一维线性拟合。运行后把关键数值登记到 results/registry.json。"""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
X = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
Y = [2.1, 3.9, 6.2, 7.8, 10.1, 11.9, 14.2, 16.1, 17.8, 20.2, 21.9, 24.1]


def fit(x, y):
    n = len(x)
    mean_x, mean_y = sum(x) / n, sum(y) / n
    slope = sum((xi - mean_x) * (yi - mean_y) for xi, yi in zip(x, y)) / sum((xi - mean_x) ** 2 for xi in x)
    intercept = mean_y - slope * mean_x
    return intercept, slope


def main():
    intercept, slope = fit(X, Y)
    predicted = [intercept + slope * xi for xi in X]
    rmse = (sum((yi - pi) ** 2 for yi, pi in zip(Y, predicted)) / len(Y)) ** 0.5
    mean_y = sum(Y) / len(Y)
    r2 = 1 - sum((yi - pi) ** 2 for yi, pi in zip(Y, predicted)) / sum((yi - mean_y) ** 2 for yi in Y)
    out = ROOT / "results" / "problem1.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"intercept": intercept, "slope": slope, "rmse": rmse, "r2": r2}, indent=2))
    print(f"intercept={intercept:.6f} slope={slope:.6f} rmse={rmse:.6f} r2={r2:.6f}")


if __name__ == "__main__":
    main()
