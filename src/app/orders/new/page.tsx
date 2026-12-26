import { OrderEditor } from "@/components/orders/create";
import CallPrefill from "@/components/arama/CallPrefill";

export default function NewOrderPage() {
  return (
    <>
      <OrderEditor mode="create" />
      <CallPrefill />
    </>
  );
}
