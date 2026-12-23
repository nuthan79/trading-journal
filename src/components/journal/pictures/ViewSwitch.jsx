"use client";

/** Table, or one of the pictures. `views` is `[[id, label], …]`. */
export default function ViewSwitch({ label, views, value, onChange }) {
  if (!views.length) return null;
  return (
    <div className="seg" role="group" aria-label={label}>
      {[["table", "Table"], ...views].map(([id, name]) => (
        <button key={id} type="button" data-on={value === id ? 1 : 0} aria-pressed={value === id}
                onClick={() => onChange(id)}>{name}</button>
      ))}
    </div>
  );
}
