import { redirect } from "next/navigation";
import LegacyResetPasswordPage from "./page";

jest.mock("next/navigation", () => ({
  redirect: jest.fn(),
}));

it("replaces the old password link with public sign-in help", () => {
  LegacyResetPasswordPage();
  expect(redirect).toHaveBeenCalledWith("/help/sign-in");
});
