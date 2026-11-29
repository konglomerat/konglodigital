import AccessGuard from "../AccessGuard";

export default function ShopAdminLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return <AccessGuard permissions="shop.manage">{children}</AccessGuard>;
}
