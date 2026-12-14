// The Department's stamp seal — the face of the game, replacing the
// scaffold mascot on the welcome screen.
export function PermitSeal() {
  return (
    <div className="permit-seal" aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- static seal asset */}
      <img src="/permit-seal.svg" alt="" width={124} height={124} />
      <span className="permit-seal__caption">*approval not guaranteed</span>
    </div>
  );
}

// Sidebar wordmark: a municipal letterhead, not a product logo.
export function DepartmentWordmark() {
  return (
    <div className="openui-agent-sidebar-header__agent-name department-wordmark">
      <span className="department-wordmark__over">Department of</span>
      <span className="department-wordmark__name">Impossible Forms</span>
    </div>
  );
}
