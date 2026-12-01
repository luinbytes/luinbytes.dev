import { domAnimation, LazyMotion } from "framer-motion";
import { SignalDesk } from "@/components/concepts/signal-desk/signal-desk";

export default function Home() {
  return (
    <LazyMotion features={domAnimation}>
      <SignalDesk />
    </LazyMotion>
  );
}
