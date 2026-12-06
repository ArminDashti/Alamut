import { Outlet } from "react-router-dom";

export function LatencyLayout() {
  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      <Outlet />
    </div>
  );
}
