import { Pressable, Text, View } from "react-native";

import type { NewsLanguage } from "@goal-app/contracts";

export function NewsLanguagePicker({
  language,
  onChange,
}: {
  language: NewsLanguage;
  onChange: (value: NewsLanguage) => void;
}) {
  return (
    <View className="flex-row gap-2">
      {(["th", "en"] as const).map((value) => (
        <Pressable
          key={value}
          accessibilityRole="button"
          accessibilityState={{ selected: value === language }}
          className="rounded-xl border border-border px-4 py-2"
          onPress={() => onChange(value)}
        >
          <Text
            className={value === language ? "font-label text-primary" : "font-label text-muted"}
          >
            {value === "th" ? "ไทย" : "English"}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
