import type { Metadata, Viewport } from "next";
import "./assets/hero-glass/hero-arc.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "活点地图 — 你的项目记忆空间",
  description: "你的项目记忆空间。人与 AI，一个大脑。",
  icons: {
    icon: "/favicon.ico",
  },
};

export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: "#071B35",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
