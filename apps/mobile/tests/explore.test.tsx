import { describe, expect, it, jest } from "@jest/globals";
import type { FootballCatalogResponse } from "@goal-app/api-client";
import { act, fireEvent, renderRouter, waitFor } from "expo-router/testing-library";
import { Stack, useLocalSearchParams } from "expo-router";
import { BackButton } from "@/components/back-button";
import { Text } from "react-native";

import { goalApi } from "@/lib/api";

import ExploreScreen from "../app/explore";

jest.mock("@/lib/api", () => ({
  goalApi: {
    exploreFootballCatalog: jest.fn(() =>
      Promise.resolve({
        data: [
          {
            entityType: "league",
            id: 8,
            imageUrl: null,
            name: "Premier League",
            country: "England",
            shortCode: "EPL",
            type: "domestic",
          },
        ],
        generatedAt: "2026-08-17T00:00:00.000Z",
        query: null,
      }),
    ),
  },
}));

function Profile() {
  const { teamId, playerId, leagueId, language } = useLocalSearchParams();
  return (
    <Text>
      Profile {teamId ?? playerId ?? leagueId}
      {language === "en" ? " EN" : ""}
    </Text>
  );
}
const routes = {
  explore: ExploreScreen,
  "player/[playerId]": Profile,
  "team/[teamId]": Profile,
  "league/[leagueId]": Profile,
};
const catalog = jest.mocked(goalApi.exploreFootballCatalog);
const firstPage: FootballCatalogResponse = {
  data: [
    {
      id: 28,
      entityType: "team",
      name: "City",
      shortCode: "CTY",
      founded: 1910,
      imageUrl: "https://images.example.org/city.png",
    },
  ],
  nextCursor: "next-city",
  message: "กำลังแสดงข้อมูลที่บันทึกไว้",
  unavailableTypes: ["league"],
  query: "City",
  generatedAt: "2026-10-24T01:00:00Z",
};
describe("ExploreScreen", () => {
  it("suggests Thai search and opens the matching English profile", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/explore" });
    await screen.findByText("Premier League");
    const search = screen.getByPlaceholderText(/แมนยู/);
    catalog.mockResolvedValueOnce({
      ...firstPage,
      data: [],
      message: null,
      nextCursor: null,
      unavailableTypes: [],
    });
    await fireEvent.changeText(search, "ไม่พบทีมนี้");
    await screen.findByText(/ลองใช้ชื่อภาษาอังกฤษ/);
    catalog.mockResolvedValueOnce({
      ...firstPage,
      data: [
        {
          entityType: "team",
          id: 28,
          name: "Manchester United",
          founded: null,
          imageUrl: null,
          shortCode: null,
        },
      ],
      message: null,
      nextCursor: null,
      unavailableTypes: [],
    });
    await fireEvent.changeText(search, "แมนยู");
    await fireEvent.press(await screen.findByText("Manchester United"));
    expect(catalog.mock.lastCall?.[0]).toMatchObject({ q: "แมนยู" });
    expect(await screen.findByText("Profile 28")).toBeTruthy();
  });
  it("uses the English search controls and preserves the score navigation", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/explore?language=en" });
    expect(screen.getByLabelText("Search leagues, teams or players")).toBeTruthy();
    expect(screen.getByText("Fixtures")).toBeTruthy();
    expect(screen.getByText("Teams")).toBeTruthy();
    await screen.findByText("Premier League");
  });
  it("loads provider football entities through the generated client", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/explore" });
    await waitFor(() => expect(screen.getByText("Premier League")).toBeTruthy());
    expect(screen.getByText("league")).toBeTruthy();
    expect(screen.getByText(/England · EPL/)).toBeTruthy();
    await screen.unmount();
  });

  it("hides stale results while a new filter or query is debouncing, then opens the correct team", async () => {
    const screen = await renderRouter(routes, { initialUrl: "/explore" });
    await screen.findByText("Premier League");
    await fireEvent.press(screen.getByText("ทีม"));
    expect(screen.queryByText("Premier League")).toBeNull();
    const input = screen.getByLabelText("ค้นหาลีก ทีม หรือนักเตะ");
    await fireEvent.changeText(input, "C");
    expect(screen.getByText(/พิมพ์อย่างน้อย/)).toBeTruthy();
    catalog.mockResolvedValueOnce({
      data: [
        {
          entityType: "team",
          id: 28,
          name: "City",
          recentLeague: { name: "Premier League", country: "Ghana" },
          shortCode: null,
          imageUrl: null,
          founded: null,
        },
      ],
      query: "City",
      generatedAt: "2026-10-24T01:00:00Z",
    });
    await fireEvent.changeText(input, " City ");
    expect(screen.queryByText("Premier League")).toBeNull();
    expect(await screen.findByText(/Premier League · Ghana/)).toBeTruthy();
    await fireEvent.press(await screen.findByText("City"));
    expect(catalog.mock.lastCall?.[0]).toMatchObject({ types: "team", q: "City" });
    expect(await screen.findByText("Profile 28")).toBeTruthy();
  });
  it("distinguishes players by recorded squad and opens the selected ID", async () => {
    catalog.mockResolvedValueOnce({
      data: ["Antigua GFC", "Fulham"].map((recentSquad, i) => ({
        entityType: "player" as const,
        id: i + 41,
        displayName: "A. Robinson",
        imageUrl: null,
        dateOfBirth: null,
        recentSquad,
      })),
      generatedAt: "2026-12-01T00:00:00Z",
      query: "Robinson",
    });
    const screen = await renderRouter(routes, { initialUrl: "/explore?q=Robinson&types=player" });
    await screen.findByText(/มีชื่อล่าสุดกับ Antigua GFC/);
    await fireEvent.press(screen.getByText(/มีชื่อล่าสุดกับ Fulham/));
    expect(await screen.findByText("Profile 42")).toBeTruthy();
  });
  it("opens a linked player query, retries a failed request and drills into its profile", async () => {
    catalog.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
      data: [
        { entityType: "player", id: 35, displayName: "Alice", imageUrl: null, dateOfBirth: null },
      ],
      query: "Alice",
      generatedAt: "2026-10-24T01:00:00Z",
    });
    const screen = await renderRouter(routes, { initialUrl: "/explore?types=player&q=Alice" });
    await screen.findByText("ค้นหาข้อมูลไม่ได้");
    expect(catalog.mock.lastCall?.[0]).toMatchObject({ types: "player", q: "Alice" });
    await fireEvent.press(screen.getByText("ลองใหม่"));
    await fireEvent.press(await screen.findByText("Alice"));
    expect(await screen.findByText("Profile 35")).toBeTruthy();
  });
  it("preserves scoped results and warnings on a failed next page and retries the same cursor without duplicate cards", async () => {
    catalog
      .mockResolvedValueOnce(firstPage)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        ...firstPage,
        nextCursor: null,
        message: null,
        unavailableTypes: [],
        data: [
          ...firstPage.data,
          {
            entityType: "player",
            id: 28,
            displayName: "City Jr",
            imageUrl: null,
            dateOfBirth: "1999-02-02",
          },
        ],
      });
    const screen = await renderRouter(routes, { initialUrl: "/explore?q=%20City%20" });
    await screen.findByText("City");
    expect(screen.getByText(/CTY · ก่อตั้ง 1910/)).toBeTruthy();
    expect(screen.getByText(/กำลังแสดงข้อมูลที่บันทึกไว้/)).toBeTruthy();
    expect(screen.getByText(/โหลดข้อมูลไม่ได้ครบ.*ลีก/)).toBeTruthy();
    const image = screen.getByLabelText("รูป City");
    expect(image.props.source).toEqual({ uri: "https://images.example.org/city.png" });
    await fireEvent(image, "error");
    expect(screen.getByText("CI")).toBeTruthy();
    await fireEvent.press(screen.getByText("โหลดเพิ่มเติม"));
    expect(screen.getByText("City")).toBeTruthy();
    const params = { limit: 30, types: "league,team,player", q: "City", cursor: "next-city" };
    expect(catalog.mock.lastCall?.[0]).toMatchObject(params);
    await fireEvent.press(await screen.findByText(/โหลดเพิ่มเติมไม่ได้.*ลองใหม่/));
    expect(catalog.mock.lastCall?.[0]).toMatchObject(params);
    expect(screen.getAllByText("City")).toHaveLength(1);
    expect(screen.getByText(/เกิดปี 1999/)).toBeTruthy();
    expect(screen.getByText(/กำลังแสดงข้อมูลที่บันทึกไว้/)).toBeTruthy();
    expect(screen.queryByText("โหลดเพิ่มเติม")).toBeNull();
    await fireEvent.press(screen.getByText("City Jr"));
    expect(await screen.findByText("Profile 28")).toBeTruthy();
  });
  it("cancels pagination on a category change and never merges the previous page into a new search", async () => {
    let finish!: (result: FootballCatalogResponse) => void;
    catalog.mockResolvedValueOnce(firstPage).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const screen = await renderRouter(routes, { initialUrl: "/explore?q=City&types=team" });
    await fireEvent.press(await screen.findByText("โหลดเพิ่มเติม"));
    expect(catalog.mock.lastCall?.[0]).toMatchObject({
      limit: 30,
      q: "City",
      types: "team",
      cursor: "next-city",
    });
    const signal = catalog.mock.lastCall?.[1]?.signal;
    await fireEvent.press(screen.getByText("ลีก"));
    expect(signal?.aborted).toBe(true);
    await screen.findByText("Premier League");
    expect(catalog.mock.lastCall?.[0]).toEqual({ limit: 30, q: "City", types: "league" });
    await act(async () => finish(firstPage));
    expect(screen.queryByText("City")).toBeNull();
    expect(screen.queryByText(/กำลังแสดงข้อมูลที่บันทึกไว้/)).toBeNull();
    expect(screen.queryByText("โหลดเพิ่มเติม")).toBeNull();
  });
  it("distinguishes a provider outage from an empty search and recovers in the selected category", async () => {
    catalog.mockResolvedValueOnce({ ...firstPage, data: [], message: null, nextCursor: null });
    const screen = await renderRouter(routes, { initialUrl: "/explore?types=league" });
    await screen.findByText(/โหลดข้อมูลไม่ได้ครบ.*ลีก/);
    expect(screen.queryByText("ไม่พบข้อมูลที่ตรงกับคำค้นหา")).toBeNull();
    await fireEvent.press(screen.getByText("ลองใหม่"));
    await screen.findByText("Premier League");
    expect(catalog.mock.lastCall?.[0]).toMatchObject({ types: "league" });
    expect(screen.queryByText(/โหลดข้อมูลไม่ได้ครบ/)).toBeNull();
  });
  it("keeps the language on profile links from English search results", async () => {
    catalog.mockResolvedValueOnce(firstPage);
    const screen = await renderRouter(routes, {
      initialUrl: "/explore?language=en&q=City&types=team",
    });
    expect(await screen.findByText("Showing saved results")).toBeTruthy();
    await fireEvent.press(await screen.findByText("City"));
    expect(screen.getByText("Profile 28 EN")).toBeTruthy();
  });
  it("retains the last query, filter and loaded results on back from a profile", async () => {
    catalog.mockResolvedValueOnce(firstPage);
    const screen = await renderRouter(
      {
        ...routes,
        _layout: () => <Stack screenOptions={{ headerShown: false, animation: "none" }} />,
        "team/[teamId]": () => <BackButton fallback="/explore" />,
      },
      { initialUrl: "/explore" },
    );
    await fireEvent.press(screen.getByText("ทีม"));
    await fireEvent.changeText(screen.getByLabelText("ค้นหาลีก ทีม หรือนักเตะ"), "City");
    await fireEvent.press(await screen.findByText("City"));
    await fireEvent.press(screen.getByText("← ย้อนกลับ"));
    expect(screen.getByDisplayValue("City")).toBeTruthy();
    expect(screen.getByRole("button", { name: "ทีม", selected: true })).toBeTruthy();
    expect(screen.getByText("City")).toBeTruthy();
    expect(screen.getByText("โหลดเพิ่มเติม")).toBeTruthy();
  });
});
