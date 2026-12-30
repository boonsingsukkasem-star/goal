import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, renderRouter, waitFor } from "expo-router/testing-library";
import { Pressable, Text } from "react-native";

import { useAiResult } from "@/lib/use-ai-result";

describe("AI analysis", () => {
  it("releases the button on read failure and retrieves cached results immediately on retry", async () => {
    const read = jest
      .fn<() => Promise<{ status: "completed" }>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ status: "completed" });
    function Panel() {
      const ai = useAiResult(read);
      return (
        <Pressable disabled={ai.pending} onPress={ai.refresh}>
          <Text>{ai.error ?? ai.result?.status ?? "loading"}</Text>
        </Pressable>
      );
    }
    const screen = await renderRouter({ index: Panel });
    await waitFor(() => expect(screen.getByText("โหลดผลวิเคราะห์ไม่ได้ชั่วคราว")).toBeTruthy());
    await fireEvent.press(screen.getByText("โหลดผลวิเคราะห์ไม่ได้ชั่วคราว"));
    await waitFor(() => expect(screen.getByText("completed")).toBeTruthy());
    expect(read).toHaveBeenCalledTimes(2);
  });
});
