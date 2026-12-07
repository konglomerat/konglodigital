import AccessGuard from "../AccessGuard";

export default function ActivityLogLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return <AccessGuard permissions="activity.view">{children}</AccessGuard>;
}
