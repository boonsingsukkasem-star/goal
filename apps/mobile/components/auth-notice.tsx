import { Text, View } from "react-native";

export function AuthNotice({
  children,
  success = false,
  en,
}: {
  children: string;
  success?: boolean;
  en: boolean;
}) {
  return (
    <View
      className={
        success
          ? "mt-4 border border-primary/40 bg-primary/5 px-4 py-3"
          : "mt-4 border border-destructive/60 bg-destructive/10 px-4 py-3"
      }
    >
      <Text
        accessibilityRole={success ? undefined : "alert"}
        accessibilityLiveRegion={success ? "polite" : "assertive"}
        className={`${en ? "font-body" : "font-body-thai"} ${success ? "text-muted" : "text-destructive"}`}
      >
        {children}
      </Text>
    </View>
  );
}
