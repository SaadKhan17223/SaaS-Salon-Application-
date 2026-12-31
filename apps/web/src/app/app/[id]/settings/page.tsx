import { redirect } from 'next/navigation';

/** An older address that people may have saved. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/app/${(await params).id}/salon`);
}
