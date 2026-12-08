// Призы — валовые выплаты, затраты — все входы и ре-энтри, прибыль — их разница.
// ROI считаем от суммарных затрат, а не как среднее процентов отдельных турниров.
function financialResult(winnings, invested) {
  const profit = winnings - invested;
  return { profit, roi: invested > 0 ? Math.round(profit / invested * 100) : null };
}

module.exports = { financialResult };
