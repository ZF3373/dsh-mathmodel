= 问题1的模型建立与求解

设回归模型为 $ y_i = beta_0 + beta_1 x_i + varepsilon_i quad (i = 1, 2, dots, 12) $，其中 $beta_0$ 为截距，$beta_1$ 为斜率，$varepsilon_i$ 为随机误差。参数由最小二乘法估计，即最小化残差平方和 $ sum_(i=1)^12 (y_i - beta_0 - beta_1 x_i)^2 $。对两个参数分别求偏导并令其为零，得到闭式解。

将样本数据代入，得到斜率 $beta_1 = 2.001$，截距 $beta_0 = 0.01818$。拟合直线与观测点的对比见@fig-fit：各点紧贴直线两侧，偏离幅度在整个区间内大致相同，没有出现系统性的弯曲。

#figure(
  image("../../figures/fig_fit.pdf", width: 80%),
  caption: [观测点与最小二乘拟合直线],
) <fig-fit>
