import type { Metadata } from "next";
import { Toaster } from "sonner";
import ConfirmHost from "@/components/ui/ConfirmHost";
import SuccessTick from "@/components/ui/SuccessTick";
import "./globals.css";

export const metadata: Metadata = {
  title: "Capital Craft — EPC Portal",
  description: "Solar lending aggregator — EPC onboarding & loan applications.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800;900&family=Space+Grotesk:wght@400;500;600;700;800&family=Satisfy&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="bg-bg text-text font-sans antialiased">
        {children}
        {/* App-wide: toasts (lib/notify) and the OK / Cancel pop-up (lib/confirm). */}
        <Toaster richColors position="top-right" icons={{ success: <SuccessTick /> }} toastOptions={{ style: { fontSize: "13px" } }} />
        <ConfirmHost />
      </body>
    </html>
  );
}
