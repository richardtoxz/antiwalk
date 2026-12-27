import type { Metadata } from "next";
import TransitShell from "./components/TransitShell";

export const metadata: Metadata = {
  title: {
    absolute: "Antiwalk - Ônibus e metrô do DF em tempo real",
  },
  description:
    "Aplicativo de transporte público do Distrito Federal. Encontre linhas de ônibus, estações de metrô e planeje suas rotas.",
};

export default function Home() {
  return <TransitShell />;
}
