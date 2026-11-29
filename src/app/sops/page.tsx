import { SopsBrowser } from "./SopsBrowser";

export const metadata = { title: "SOPs" };

export default function SopsPage() {
  return (
    <main className="w-full max-w-2xl px-4 pad:px-7 lg:max-w-6xl pb-24 pt-6">
      <SopsBrowser />
    </main>
  );
}
