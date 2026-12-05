import { useId, useMemo, useRef, useState } from "react";

// Type-ahead employee picker: type a name, employee code, COSEC ID or
// department; arrow keys + Enter pick. Once picked it shows the employee with
// a "Change" link. Used by Leave (apply for an employee) and F&F (estimate).
// employees: [{ employeeId, name, department?, section?, cosecId? }]

export const initials = (name) =>
  String(name || "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

// id: the input's id, for a <label htmlFor>; without one the input is labelled "Employee".
export default function EmployeePicker({ employees, value, onChange, id, autoFocus = false, placeholder = "Type a name, ID or department", limit = 8 }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef(null);
  const listId = useId();
  const q = query.trim().toLowerCase();
  const matches = useMemo(
    () =>
      (q
        ? employees.filter(
            (e) =>
              e.name.toLowerCase().includes(q) ||
              String(e.employeeId).toLowerCase().includes(q) ||
              (e.cosecId != null && String(e.cosecId).toLowerCase().includes(q)) ||
              (e.department || "").toLowerCase().includes(q)
          )
        : employees
      ).slice(0, limit),
    [employees, q, limit]
  );

  if (value) {
    return (
      <div className="lvm-picked">
        <span className="lv-avatar" aria-hidden="true">
          {initials(value.name)}
        </span>
        <div>
          <b>{value.name}</b>
          <span>
            {value.employeeId}
            {value.cosecId && value.cosecId !== value.employeeId ? ` · ID ${value.cosecId}` : ""}
            {value.department ? ` · ${value.department}` : ""}
            {value.section ? ` · ${value.section}` : ""}
          </span>
        </div>
        <button
          type="button"
          className="lvm-link"
          onClick={() => {
            onChange(null);
            setTimeout(() => input.current?.focus(), 0);
          }}
        >
          Change
        </button>
      </div>
    );
  }

  const pick = (e) => {
    onChange(e);
    setQuery("");
    setOpen(false);
  };
  return (
    <div className="lvm-combo">
      <input
        ref={input}
        id={id}
        autoFocus={autoFocus}
        autoComplete="off"
        placeholder={placeholder}
        value={query}
        role="combobox"
        aria-label={id ? undefined : "Employee"}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(i + 1, matches.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter" && open && matches[active]) {
            e.preventDefault();
            pick(matches[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {open && (
        <ul id={listId} className="lvm-options" role="listbox">
          {matches.length ? (
            matches.map((e, i) => (
              <li
                key={e.employeeId}
                role="option"
                aria-selected={i === active}
                className={i === active ? "active" : undefined}
                onMouseDown={(ev) => {
                  ev.preventDefault();
                  pick(e);
                }}
                onMouseEnter={() => setActive(i)}
              >
                <b>{e.name}</b>
                <span>
                  {e.employeeId}
                  {e.department ? ` · ${e.department}` : ""}
                </span>
              </li>
            ))
          ) : (
            <li className="lvm-none">No employee matches "{query}"</li>
          )}
          {!q && employees.length > matches.length && <li className="lvm-none">Type to find the other {employees.length - matches.length}…</li>}
        </ul>
      )}
    </div>
  );
}
