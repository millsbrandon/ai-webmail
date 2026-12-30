import type { Metadata, Viewport } from "next";
import "./globals.css";
import { NavigationGuard } from "../components/navigation-guard";

export const viewport: Viewport = {
	width: "device-width",
	initialScale: 1,
	viewportFit: "cover",
	interactiveWidget: "resizes-content",
	themeColor: [
		{ media: "(prefers-color-scheme: light)", color: "#f8fafc" },
		{ media: "(prefers-color-scheme: dark)", color: "#0b1220" },
	],
};

export const metadata: Metadata = {
	title: "AI Webmail",
	description: "A private shared inbox for existing IMAP/SMTP accounts.",
};

export default function RootLayout({
	children,
}: Readonly<{ children: React.ReactNode }>) {
	return (
		<html lang="en">
			<body>
				<NavigationGuard />
				{children}
			</body>
		</html>
	);
}
