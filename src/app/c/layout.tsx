import type { Metadata, Viewport } from "next";
import "./customer.css";

export const metadata: Metadata = {
  title: "Dellivery Assist",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
  icons: { icon: "/icons/parcel.svg", apple: "/icons/parcel-192.png" },
};

export const viewport: Viewport = { interactiveWidget: "resizes-content" };

export default function CustomerLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-dvh items-center justify-center bg-surface-low min-[769px]:p-5 dark:bg-transparent">
      <main className="customer relative flex h-full w-full flex-col overflow-hidden bg-surface font-sans text-sm leading-[1.5] text-ink min-[769px]:max-h-[904px] min-[769px]:max-w-[410px] min-[769px]:rounded-[40px] min-[769px]:border-[9px] min-[769px]:border-call-dark dark:min-[769px]:border-line min-[769px]:shadow-2xl">
        {children}
      </main>
    </div>
  );
}
