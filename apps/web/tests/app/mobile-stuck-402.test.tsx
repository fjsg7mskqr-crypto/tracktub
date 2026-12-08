// @vitest-environment jsdom
// #402 — iPhone Safari: tab bar / screen "stuck". Guards for each root cause.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { lockBodyScroll } from "@/lib/scroll-lock";
import { AppShell } from "@/components/app/AppShell";
import { ReadingSheet } from "@/components/visit/ReadingSheet";
import { AddedList } from "@/components/visit/AddedList";
import { Modal } from "@/components/ui/Modal";
import { viewport } from "@/app/layout";
import manifest from "@/app/manifest";
import type { VisitSnapshot } from "@/lib/visit";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));
// layout.tsx builds fonts at import time; only its `viewport` export matters here.
vi.mock("next/font/local", () => ({
  default: () => ({ variable: "", className: "" }),
}));
vi.mock("next/font/google", () => ({
  Inter: () => ({ variable: "", className: "" }),
  JetBrains_Mono: () => ({ variable: "", className: "" }),
  Space_Grotesk: () => ({ variable: "", className: "" }),
  Archivo: () => ({ variable: "", className: "" }),
}));

afterEach(() => {
  cleanup();
  document.body.removeAttribute("style");
});

const bodyOverflow = () => document.body.style.overflow;

describe("scroll lock", () => {
  it("locks and restores the original overflow", () => {
    document.body.style.overflow = "scroll";
    const unlock = lockBodyScroll();
    expect(bodyOverflow()).toBe("hidden");
    unlock();
    expect(bodyOverflow()).toBe("scroll");
  });

  it("nested locks released out of order still restore the page", () => {
    const a = lockBodyScroll();
    const b = lockBodyScroll();
    a(); // opened first, closed first — the old per-overlay code stuck here
    expect(bodyOverflow()).toBe("hidden");
    b();
    expect(bodyOverflow()).toBe("");
  });

  it("release is idempotent", () => {
    const a = lockBodyScroll();
    const b = lockBodyScroll();
    a();
    a();
    expect(bodyOverflow()).toBe("hidden"); // b still holds it
    b();
    expect(bodyOverflow()).toBe("");
    lockBodyScroll()();
    expect(bodyOverflow()).toBe("");
  });

  it("restores when the guarded code throws", () => {
    const unlock = lockBodyScroll();
    expect(() => {
      try {
        throw new Error("boom");
      } finally {
        unlock();
      }
    }).toThrow("boom");
    expect(bodyOverflow()).toBe("");
  });
});

function snapshot(): VisitSnapshot {
  return {
    visitId: "v1",
    propertyId: "p1",
    propertyName: "Cedar Cabin",
    status: "draft",
    openedAt: "2026-10-27T09:42:00.000Z",
    photos: [],
    found: null,
    foundAt: null,
    left: null,
    leftAt: null,
    work: [],
    added: [],
    productSuggestions: [],
    notes: "",
    flag: null,
    openItems: [],
    nextVisit: null,
    scheduledHere: null,
    previous: null,
  };
}

describe("overlays restore the page on unmount", () => {
  it("ReadingSheet", () => {
    const { unmount } = render(
      <ReadingSheet
        snapshot={snapshot()}
        initialKind="found"
        onLog={async () => {}}
        onClose={() => {}}
      />
    );
    expect(bodyOverflow()).toBe("hidden");
    unmount();
    expect(bodyOverflow()).toBe("");
  });

  it("Modal opened over a sheet, closed in either order", () => {
    const sheet = render(
      <ReadingSheet
        snapshot={snapshot()}
        initialKind="found"
        onLog={async () => {}}
        onClose={() => {}}
      />
    );
    const modal = render(
      <Modal open onClose={() => {}} title="t">
        x
      </Modal>
    );
    sheet.unmount(); // first opened, first closed
    expect(bodyOverflow()).toBe("hidden");
    modal.unmount();
    expect(bodyOverflow()).toBe("");
  });

  it("AddedList amount sheet", () => {
    const { unmount } = render(
      <AddedList
        added={[{ product: "Chlorine", amount: "3 oz" }]}
        suggestions={[]}
        onChange={() => {}}
      />
    );
    fireEvent.click(screen.getByText(/Chlorine/));
    // If the amount sheet opened it locked the page; either way unmount frees it.
    unmount();
    expect(bodyOverflow()).toBe("");
  });
});

describe("tab bar", () => {
  const FIXED_BREAKERS = [
    "transform",
    "filter",
    "perspective",
    "willChange",
    "contain",
    "backdropFilter",
  ] as const;

  it("has no ancestor that turns position:fixed into position:absolute", () => {
    render(
      <AppShell tz="America/Detroit">
        <p>page</p>
      </AppShell>
    );
    const nav = screen.getByRole("navigation", { name: "App navigation" });
    expect(nav.style.position).toBe("fixed");
    expect(nav.style.bottom).toBe("0px");
    for (let el = nav.parentElement; el; el = el.parentElement) {
      const cs = getComputedStyle(el);
      for (const prop of FIXED_BREAKERS) {
        const v = cs[prop];
        expect(
          !v || ["none", "auto", "normal", ""].includes(v),
          `${el.tagName}.${el.className} sets ${prop}: ${v}`
        ).toBe(true);
      }
    }
    // Class-based ancestors: the .tt-app scope must not set any of them.
    const tokens = readFileSync("src/app/app-tokens.css", "utf8");
    const scope = /\.tt-app\s*\{([^}]*)\}/.exec(tokens)?.[1] ?? "";
    expect(scope).not.toMatch(
      /\b(transform|filter|perspective|will-change|contain|backdrop-filter)\s*:/
    );
  });

  it("steps aside while a text field has focus and returns after", () => {
    render(
      <AppShell tz="America/Detroit">
        <textarea aria-label="Notes" />
        <input type="file" aria-label="Camera" />
      </AppShell>
    );
    const nav = () => screen.getByRole("navigation", { hidden: true });
    expect(nav().style.display).toBe("flex");
    const notes = screen.getByLabelText("Notes");
    act(() => notes.focus());
    expect(nav().style.display).toBe("none");
    act(() => notes.blur());
    expect(nav().style.display).toBe("flex");
    // A file input (the native camera) is not a keyboard.
    act(() => screen.getByLabelText("Camera").focus());
    expect(nav().style.display).toBe("flex");
  });

  it("removes its document listeners on unmount", () => {
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    const { unmount } = render(
      <AppShell tz="America/Detroit">
        <p />
      </AppShell>
    );
    const added = add.mock.calls.filter(([t]) =>
      ["focusin", "focusout", "visibilitychange"].includes(t)
    );
    unmount();
    for (const [type, fn] of added)
      expect(remove).toHaveBeenCalledWith(type, fn);
    add.mockRestore();
    remove.mockRestore();
  });
});

describe("viewport, manifest, orientation", () => {
  it("never disables zoom", () => {
    const v = viewport as Record<string, unknown>;
    expect(v.maximumScale).toBeUndefined();
    expect(v.userScalable).toBeUndefined();
    expect(v.width).toBe("device-width");
    expect(v.initialScale).toBe(1);
  });

  it("manifest does not pin an orientation", () => {
    expect(manifest()).not.toHaveProperty("orientation");
  });

  it("no code locks orientation or hides content by orientation", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(tsx?|css)$/.test(name)) files.push(p);
      }
    };
    walk("src");
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/orientation\s*\.\s*lock|lockOrientation/);
      expect(src, f).not.toMatch(/@media[^{]*orientation/);
    }
  });

  it("no bare 100vh remains without a 100dvh sibling", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    const lines = css.split("\n");
    lines.forEach((line, i) => {
      if (/100vh/.test(line))
        expect(lines[i + 1], `globals.css:${i + 1}`).toMatch(/100dvh/);
    });
  });
});
