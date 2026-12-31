import { Alert, Linking, Pressable, Text, View } from "react-native";

const siteUrl = (
  process.env.EXPO_PUBLIC_SITE_URL?.trim() || "https://web-chi-mocha-78.vercel.app"
).replace(/\/$/, "");
const legalLinks = [
  { label: "PRIVACY", url: `${siteUrl}/privacy` },
  { label: "SUPPORT", url: `${siteUrl}/support` },
  { label: "DELETE ACCOUNT", url: `${siteUrl}/account-deletion` },
] as const;

async function openExternalPage(url: string, en: boolean) {
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert(
      en ? "Could not open the page" : "เปิดหน้าเว็บไม่สำเร็จ",
      en ? "Check your connection and try again." : "กรุณาลองใหม่เมื่อเชื่อมต่ออินเทอร์เน็ต",
    );
  }
}

export function LegalLinks({ en = false }: { en?: boolean }) {
  return (
    <View className="mt-6 rounded-lg border border-border bg-surface p-5">
      <Text className="font-label text-xs tracking-[2px] text-muted">LEGAL &amp; SUPPORT</Text>
      <View className="mt-4 flex-row flex-wrap gap-3">
        {legalLinks.map((link) => (
          <Pressable
            accessibilityHint={en ? "Opens in your web browser" : "เปิดในเว็บเบราว์เซอร์"}
            accessibilityRole="link"
            className="rounded-sm border border-border px-4 py-3"
            key={link.url}
            onPress={() => void openExternalPage(link.url, en)}
          >
            <Text className="font-label text-sm text-foreground">{link.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
