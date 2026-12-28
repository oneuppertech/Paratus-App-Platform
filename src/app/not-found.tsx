import { AuthCard } from "@/components/site";
import { LinkButton } from "@/components/ui";

export default function NotFound() { return <main id="main"><AuthCard title="We cannot find that page" intro="The link may be old, or the page may have moved."><LinkButton href="/" className="w-full">Go to the home page</LinkButton></AuthCard></main>; }
