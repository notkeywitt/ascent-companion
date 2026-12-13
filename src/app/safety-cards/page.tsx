import { SafetyCards } from "./SafetyCards";

export const metadata = { title: "First Aid Cards" };

export default function SafetyCardsPage() {
  return (
    <main className="w-full max-w-2xl px-4 pad:px-7 pb-24 pt-6">
      <SafetyCards />
    </main>
  );
}
