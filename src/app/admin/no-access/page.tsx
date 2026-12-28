import { AuthCard } from "@/components/site";
import { LinkButton } from "@/components/ui";

export default function NoAccess() { return <main id="main"><AuthCard title="You do not have access to this page" intro="Your role does not include it. This attempt has been recorded."><LinkButton href="/admin" className="w-full">Go to my start page</LinkButton></AuthCard></main>; }
