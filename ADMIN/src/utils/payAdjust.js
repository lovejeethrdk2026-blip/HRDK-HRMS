// The month's Add-ons and Less-ons (Payroll > Add-on / Less-on) per employee,
// for Monthly Salary and Attendance Register > Month summary.
//   data: GET /api/pay-components/amounts?month=YYYY-MM
// -> Map(COSEC ID -> { addons: [{ code, name, amount }], lessons: [same], addTotal, lessonTotal })
// in the component list's order.
export function adjustmentsOf({ components, amounts }) {
  const result = new Map();
  for (const component of components) {
    for (const row of amounts) {
      if (row.code !== component.code) continue;
      if (!result.has(row.employeeId)) result.set(row.employeeId, { addons: [], lessons: [], addTotal: 0, lessonTotal: 0 });
      const mine = result.get(row.employeeId);
      const addon = component.type === "addon";
      mine[addon ? "addons" : "lessons"].push({ code: row.code, name: component.name, amount: row.amount });
      mine[addon ? "addTotal" : "lessonTotal"] += row.amount;
    }
  }
  return result;
}
