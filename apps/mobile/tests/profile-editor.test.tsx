import type { UserProfileDto } from "@goal-app/api-client";
import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render, waitFor } from "@testing-library/react-native";

import { ProfileEditor } from "@/components/profile-editor";

const mockEq = jest.fn(() => ({
  select: () => ({
    single: async () => ({
      data: {
        user_id: "member",
        display_name: "สมชาย",
        avatar_url: null,
        locale: "th-TH",
        timezone: "Asia/Tokyo",
        updated_at: "new",
      },
      error: null,
    }),
  }),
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
    });
    expect(onSaved.mock.calls[0]?.[0]).toEqual({
      ...profile,
      displayName: "สมชาย",
      timezone: "Asia/Tokyo",
      updatedAt: "new",
    });
    expect(mockEq).toHaveBeenCalledWith("user_id", "member");
  });

  it("can change only the time zone on an unnamed profile without resetting another locale", async () => {
    mockUpdate.mockClear();
    const screen = await render(
      <ProfileEditor
        profile={{ ...profile, displayName: null, locale: "fr-FR" }}
        busy={false}
        setBusy={jest.fn()}
        onSaved={jest.fn()}
        en
      />,
    );
    await fireEvent.press(screen.getByText("Edit profile"));
    await fireEvent.changeText(screen.getByLabelText("Time zone"), "Asia/Tokyo");
    await fireEvent.press(screen.getByText("Save profile"));
    expect(mockUpdate).toHaveBeenCalledWith({ timezone: "Asia/Tokyo" });
  });
  it("keeps the original edit baseline during a refresh and skips unchanged fields", async () => {
    mockUpdate.mockClear();
    const props = { en: true, busy: false, setBusy: jest.fn(), onSaved: jest.fn() };
    const screen = await render(<ProfileEditor {...props} profile={profile} />);
    await fireEvent.press(screen.getByText("Edit profile"));
    await fireEvent.press(screen.getByText("Save profile"));
    expect(mockUpdate).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Edit profile"));
    await fireEvent.changeText(screen.getByLabelText("Display name"), "สมชาย");
    await screen.rerender(
      <ProfileEditor {...props} profile={{ ...profile, timezone: "Asia/Tokyo" }} />,
    );
    await fireEvent.press(screen.getByText("Save profile"));
    expect(mockUpdate).toHaveBeenCalledWith({ display_name: "สมชาย" });
    expect(props.onSaved.mock.calls[0]?.[1]).toBeUndefined();
  });
});
