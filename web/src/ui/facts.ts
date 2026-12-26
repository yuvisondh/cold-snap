/** Written by research, each with its public source. Both files are optional, so nothing breaks without them. */
export interface Fact { text: string; source: string }
export interface Service { type: "food" | "library" | "health" | "shop" | "sport" | "culture" | "childcare" | "service"; name: string; source: string }

const facts = import.meta.glob<Record<string, Fact[]>>("../../../data/campus/facts.json", { import: "default" });
const services = import.meta.glob<Record<string, Service[]>>("../../../data/campus/services.json", { import: "default" });

async function look<T>(files: Record<string, () => Promise<Record<string, T[]>>>, id: string): Promise<T[]> {
  try {
    return (await Object.values(files)[0]?.())?.[id] ?? [];
  } catch {
    return [];
  }
}
export const factOf = async (id: string): Promise<Fact | null> => (await look(facts, id))[0] ?? null;
export const servicesOf = (id: string): Promise<Service[]> => look(services, id);
