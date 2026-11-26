= 符号说明

#table(
  columns: (auto, 1fr, auto),
  inset: 8pt,
  stroke: (x, y) => if y == 0 { (top: 1pt) } else if y == 1 { (bottom: 0.5pt) } else { (bottom: 0.5pt) },
  [符号], [含义], [单位],
  [$x_i$], [第 $i$ 个观测的自变量], [无],
  [$y_i$], [第 $i$ 个观测的因变量], [无],
  [$beta_0$], [回归直线的截距], [无],
  [$beta_1$], [回归直线的斜率], [无],
  [$varepsilon_i$], [第 $i$ 个观测的随机误差], [无],
)
