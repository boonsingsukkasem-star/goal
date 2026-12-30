import type { UserProfileDto } from "@goal-app/api-client";
import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render, waitFor } from "@testing-library/react-native";

import { ProfileEditor } from "@/components/profile-editor";

const mockEq = jest.fn(() => ({
  select: () => ({ single: async () => ({ data: { user_id: "member" }, error: null }) }),
}));
const mockUpdate = jest.fn(() => ({ eq: mockEq }));
jest.mock("@/lib/auth/supabase", () => ({
  getSupabaseClient: () => ({ from: () => ({ update: mockUpdate }) }),
}));

const profile: UserProfileDto = {
  id: "member",
  email: "member@example.com",
  displayName: "Member",
  avatarUrl: null,
  locale: "th-TH",
  timezone: "Asia/Bangkok",
  providers: ["email"],
  createdAt: "",
  updatedAt: "",
};

describe("ProfileEditor", () => {
  it("validates HTTPS and scopes editable fields to the signed-in member", async () => {
    const onSaved = jest.fn();
    const screen = await render(
      <ProfileEditor profile={profile} busy={false} setBusy={jest.fn()} onSaved={onSaved} />,
    );
    await fireEvent.press(screen.getByText("แก้ไขโปรไฟล์"));
    await fireEvent.changeText(screen.getByLabelText("ชื่อที่แสดง"), "  สมชาย  ");
    await fireEvent.changeText(
      screen.getByLabelText("URL รูปโปรไฟล์"),
      "http://invalid.test/a.jpg",
    );
    await fireEvent.press(screen.getByText("บันทึกโปรไฟล์"));
    expect(mockUpdate).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText("URL รูปโปรไฟล์"), "");
    await fireEvent.press(screen.getByText("บันทึกโปรไฟล์"));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(mockUpdate).toHaveBeenCalledWith({
      display_name: "สมชาย",
      avatar_url: null,
      locale: "th-TH",
      timezone: "Asia/Bangkok",
    });
    expect(mockEq).toHaveBeenCalledWith("user_id", "member");
  });
});
