import { dispatch } from "@/server/api";

export const dynamic = "force-dynamic";
const handle = async (req: Request, { params }: { params: Promise<{ path: string[] }> }) => dispatch(req, `/${(await params).path.join("/")}`);
export { handle as GET, handle as POST, handle as PATCH };
