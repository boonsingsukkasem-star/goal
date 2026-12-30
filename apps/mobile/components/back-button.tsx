import { router } from "expo-router";
import { Pressable, Text } from "react-native";

export function BackButton({ fallback }: { fallback: "/fixtures" | "/explore" }) {
  return (
    <Pressable
      accessibilityRole="button"
      className="self-start py-2 pr-4"
      onPress={() => (router.canGoBack() ? router.back() : router.replace(fallback))}
    >
      <Text className="font-body-thai text-sm text-primary">← ย้อนกลับ</Text>
    </Pressable>
  );
}
