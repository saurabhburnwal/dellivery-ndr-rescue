import { CustomerChat } from "@/components/chat/CustomerChat";

export default async function CallPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <CustomerChat key={token} token={token} openCall />;
}
