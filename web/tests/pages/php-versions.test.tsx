import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import SiteDetail from "@/pages/SiteDetail";
import SiteNew from "@/pages/SiteNew";
import { getSite } from "@/lib/api";
import { phpOptions } from "@/lib/php";

vi.mock("@/lib/api", () => ({ getSite: vi.fn() }));

function show(path: string, route: string, element: React.ReactElement) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={element} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("PHP versions", () => {
  it("offers only versions that can be installed", () => {
    expect(phpOptions("8.4")).toEqual(["8.3", "8.4", "8.5"]);
  });

  it("starts a new site on 8.4", () => {
    show("/servers/1/sites/new", "/servers/:id/sites/new", <SiteNew />);
    expect(screen.getAllByRole("combobox")[0]).toHaveTextContent("8.4");
  });

  it("still shows the version of a site on 8.2", async () => {
    vi.mocked(getSite).mockResolvedValue({
      id: "s1",
      domain: "example.com",
      php_version: "8.2",
      tier: "small",
      tls_mode: "none",
    } as Awaited<ReturnType<typeof getSite>>);
    show("/servers/1/sites/s1", "/servers/:id/sites/:siteId", <SiteDetail />);
    expect((await screen.findAllByRole("combobox"))[0]).toHaveTextContent("8.2");
  });
});
