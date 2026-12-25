import { DhErrorPages } from "@/components/dh/blocks"

export default function NotFoundPage() {
  return (
    <div className="dh-ruled-inner py-16">
      <DhErrorPages initialCode="404" />
    </div>
  )
}
