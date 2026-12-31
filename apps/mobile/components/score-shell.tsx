import { semanticColors } from "@goal-app/design-tokens";
import { Link } from "expo-router";
import {
  Calendar,
  Group,
  Home,
  PageEdit,
  Search,
  StatsUpSquare,
  UserCircle,
} from "iconoir-react-native";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { G, Path } from "react-native-svg";

const tabs = [
  ["/", Home, "สกอร์", "Scores"],
  ["/fixtures", Calendar, "โปรแกรม", "Fixtures"],
  ["/news", PageEdit, "ข่าว", "News"],
  ["/compare", StatsUpSquare, "เทียบ", "Compare"],
  ["/community", Group, "ชุมชน", "Community"],
] as const;

type Section = (typeof tabs)[number][0] | "/live" | "/explore" | "/account";

export function ScoreShell({
  active,
  en = false,
  children,
}: {
  active: Section;
  en?: boolean;
  children: ReactNode;
}) {
  function destination(pathname: Section) {
    return en ? { pathname, params: { language: "en" } } : pathname;
  }
  return (
    <SafeAreaView className="flex-1 bg-navigation">
      <View className="flex-row items-center gap-2 border-b border-border px-4 py-2">
        <Link asChild dismissTo href={destination("/")}>
          <Pressable className="mr-auto min-h-12 justify-center" accessibilityLabel="GOAL">
            <Svg width={92} height={32} viewBox="0 0 206 72">
              <G fill={semanticColors.foreground} transform="translate(10 2) skewX(-8)">
                <Path
                  fillRule="evenodd"
                  d="M21 2h23v13H23c-5 0-7 3-7 10v21c0 7 2 10 7 10h8V44H22V32h23v36H21C9 68 3 60 3 47V23C3 10 9 2 21 2Z"
                />
                <Path
                  fillRule="evenodd"
                  d="M69 2h5c13 0 20 8 20 22v22c0 14-7 22-20 22h-5c-13 0-20-8-20-22V24C49 10 56 2 69 2Zm2 13c-6 0-8 3-8 10v20c0 7 2 10 8 10h1c6 0 8-3 8-10V25c0-7-2-10-8-10h-1Z"
                />
                <Path
                  fillRule="evenodd"
                  d="M106 2h19l16 66h-15l-3-14h-16l-3 14H90l16-66Zm4 40h11l-5-27h-1l-5 27Z"
                />
                <Path fillRule="evenodd" d="M144 2h15v53h27v13h-42V2Z" />
              </G>
            </Svg>
          </Pressable>
        </Link>
        <Link asChild dismissTo href={destination("/live")}>
          <Pressable
            className={
              active === "/live"
                ? "min-h-11 justify-center bg-primary px-4"
                : "min-h-11 justify-center border border-border bg-surface px-4"
            }
          >
            <Text
              className={
                active === "/live"
                  ? "font-label text-primary-foreground"
                  : "font-label text-foreground"
              }
            >
              LIVE
            </Text>
          </Pressable>
        </Link>
        <Link dismissTo href={destination("/explore")} asChild>
          <Pressable
            className="size-11 items-center justify-center"
            accessibilityLabel={en ? "Search" : "ค้นหาทีม ลีก และนักเตะ"}
          >
            <Search
              width={22}
              height={22}
              color={active === "/explore" ? semanticColors.primary : semanticColors.muted}
            />
          </Pressable>
        </Link>
        <Link dismissTo href={destination("/account")} asChild>
          <Pressable
            className={
              active === "/account"
                ? "size-11 items-center justify-center border bg-surface border-primary"
                : "size-11 items-center justify-center border bg-surface border-border"
            }
            accessibilityLabel={en ? "Account" : "บัญชีผู้ใช้"}
          >
            <UserCircle
              width={23}
              height={23}
              color={active === "/account" ? semanticColors.primary : semanticColors.foreground}
            />
          </Pressable>
        </Link>
      </View>
      <View className="flex-1 bg-background">{children}</View>
      <View className="flex-row border-t border-border px-1 pt-1">
        {tabs.map(([path, Icon, thai, english]) => {
          const selected = active === path;
          return (
            <Link asChild dismissTo href={destination(path)} key={path}>
              <Pressable
                accessibilityState={{ selected }}
                className="min-h-14 flex-1 items-center justify-center gap-1"
              >
                <Icon
                  width={20}
                  height={20}
                  color={selected ? semanticColors.primary : semanticColors.muted}
                />
                <Text
                  className={`${en ? "font-label" : "font-body-thai"} text-[11px] ${selected ? "text-primary" : "text-muted"}`}
                >
                  {en ? english : thai}
                </Text>
              </Pressable>
            </Link>
          );
        })}
      </View>
    </SafeAreaView>
  );
}
