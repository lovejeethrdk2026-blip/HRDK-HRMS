import { useEffect, useState } from "react";
import api from "../api/axios";
import { useLive } from "../api/live";

// Dashboard > Today's birthdays: active employees born on this day, from
// GET /api/employees/birthdays. Asked again every 30 minutes, so a page left
// open overnight moves on to the new day.

const REFRESH_MS = 30 * 60 * 1000;

export default function TodaysBirthdays() {
  const [employees, setEmployees] = useState(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  useLive(["employees"], () => setTick((t) => t + 1));

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { data } = await api.get("/employees/birthdays");
        if (cancelled) return;
        setEmployees(data.employees || []);
        setError("");
      } catch (err) {
        if (!cancelled) setError(err.response?.data?.message || err.message);
      }
    }
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [tick]);

  return (
    <section className="card bday">
      <h3 className="card-title">Today's birthdays{employees?.length ? ` (${employees.length})` : ""}</h3>
      {error ? (
        <p className="kpi-sub">Could not load birthdays: {error}</p>
      ) : !employees ? (
        <p className="kpi-sub">Loading birthdays…</p>
      ) : !employees.length ? (
        <p className="kpi-sub">No birthdays today.</p>
      ) : (
        <ul className="bday-list">
          {employees.map((e) => (
            <li key={e.employeeId}>
              <span className="bday-name">{e.name}</span>
              <span className="bday-dept">
                {[e.employeeId, e.department, e.subDepartment].filter(Boolean).join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
