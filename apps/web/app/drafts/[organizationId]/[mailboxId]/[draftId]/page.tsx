import { notFound } from "next/navigation";
import { SharedDraft } from "../../../../../components/shared-draft";

export default async function DraftPage({
	params,
}: {
	params: Promise<{
		organizationId: string;
		mailboxId: string;
		draftId: string;
	}>;
}) {
	if (process.env.NODE_ENV === "production") notFound();
	const { organizationId, mailboxId, draftId } = await params;
	if (
		![organizationId, mailboxId, draftId].every((id) =>
			/^[a-f0-9-]{36}$/i.test(id),
		)
	)
		notFound();
	return (
		<main className="shared-draft">
			<h1>Shared test draft</h1>
			<SharedDraft
				key={`${organizationId}/${mailboxId}/${draftId}`}
				endpoint={`/api/organizations/${organizationId}/mailboxes/${mailboxId}/drafts/${draftId}`}
			/>
		</main>
	);
}
