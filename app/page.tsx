import { RidgeHome } from "@/components/ridge/ridge-home";
import { githubData } from "@/lib/github-data";

export default function Home() {
  return <RidgeHome data={githubData} />;
}
