import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DesktopTopNav } from "@/components/layout/DesktopTopNav";
import { MobileBottomDock } from "@/components/layout/MobileBottomDock";
import { getAvatarInitials } from "@/components/layout/navConfig";
import { MotionProvider } from "@/components/providers/MotionProvider";
import { ThemeToggle } from "@/components/ui/ThemeToggle";

const mockSetTheme = vi.fn();

vi.mock("next-themes", () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useTheme: () => ({
    resolvedTheme: "light",
    setTheme: mockSetTheme,
  }),
}));

describe("Navigation & Theme Shell", () => {
  it("computes user initials safely", () => {
    expect(getAvatarInitials("Elena Lin", null)).toBe("EL");
    expect(getAvatarInitials(null, "alex.chen@example.com")).toBe("AC");
    expect(getAvatarInitials(null, null)).toBe("IN");
  });

  it("renders all 5 desktop navigation links with aria-current on active section", () => {
    render(
      <MotionProvider>
        <DesktopTopNav activeSection="shorts" userName="Elena Lin" />
      </MotionProvider>
    );

    const shortsLink = screen.getByRole("link", { name: "Shorts" });
    expect(shortsLink).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "Videos" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Games" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toBeInTheDocument();
  });

  it("expands only the active label inside the mobile bottom dock", () => {
    render(
      <MotionProvider>
        <MobileBottomDock activeSection="videos" />
      </MotionProvider>
    );

    const nav = screen.getByRole("navigation", { name: "Primary mobile dock" });
    expect(nav).toHaveTextContent("Videos");
    expect(nav).not.toHaveTextContent("Shorts");
    expect(nav).not.toHaveTextContent("Games");
  });

  it("toggles theme and persists cookie", () => {
    render(<ThemeToggle size="desktop" section="dashboard" />);
    const btn = screen.getByTestId("theme-toggle-desktop");
    fireEvent.click(btn);
    expect(mockSetTheme).toHaveBeenCalledWith("dark");
    expect(document.cookie).toContain("intent-theme=dark");
  });
});
