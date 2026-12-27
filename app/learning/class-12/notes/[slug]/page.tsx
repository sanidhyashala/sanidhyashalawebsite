import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { notFound, redirect } from "next/navigation";
import { createAdminSupabaseClient } from "@/app/lib/admin/supabase-admin";
import { getPublishedResourceContent } from "@/lib/learning/content";
import ResourceContentRenderer from "@/components/learning/ResourceContentRenderer";
import ResourceContentPdf from "@/components/learning/ResourceContentPdf";

type NotesPageProps = {
  params: Promise<{
    slug: string;
  }>;
};

type CurriculumNodeRow = {
  id: string;
  display_name: string;
  parent_node_id: string | null;
};

export default async function NoteResourcePage({ params }: NotesPageProps) {
  const { slug } = await params;

  // -------------------------------------------------------
  // Authentication
  // -------------------------------------------------------

  const { isAuthenticated, userId } = await auth();

  if (!isAuthenticated || !userId) {
    redirect(
      `/sign-in?redirect_url=${encodeURIComponent(
        `/learning/class-12/notes/${slug}`,
      )}`,
    );
  }

  // -------------------------------------------------------
  // Fast direct lookup for the requested published NOTE
  // instead of scanning all Class XII subjects & chapters
  // -------------------------------------------------------

  const adminSupabase = createAdminSupabaseClient();

  const [programRes, resourceRes] = await Promise.all([
    adminSupabase
      .from("programs")
      .select("id, name, slug, status")
      .eq("slug", "class-12")
      .eq("status", "PUBLISHED")
      .maybeSingle(),
    adminSupabase
      .from("resources")
      .select("id, title, slug, resource_type, access_type, status, content_source")
      .eq("slug", slug)
      .eq("resource_type", "NOTE")
      .eq("status", "PUBLISHED")
      .maybeSingle(),
  ]);

  if (programRes.error) {
    throw new Error(`Failed to load learning program: ${programRes.error.message}`);
  }

  if (resourceRes.error) {
    throw new Error(`Failed to load note resource: ${resourceRes.error.message}`);
  }

  const program = programRes.data;
  const noteResource = resourceRes.data;

  if (!program || !noteResource) {
    notFound();
  }

  const [versionsRes, mappingsRes] = await Promise.all([
    adminSupabase
      .from("curriculum_versions")
      .select("id")
      .eq("program_id", program.id)
      .eq("status", "PUBLISHED"),
    adminSupabase
      .from("resource_curriculum_nodes")
      .select("curriculum_node_id")
      .eq("resource_id", noteResource.id),
  ]);

  if (versionsRes.error) {
    throw new Error(`Failed to load curriculum version: ${versionsRes.error.message}`);
  }

  if (mappingsRes.error) {
    throw new Error(`Failed to load resource mapping: ${mappingsRes.error.message}`);
  }

  const curriculumVersion =
    versionsRes.data && versionsRes.data.length === 1
      ? versionsRes.data[0]
      : null;

  const mappedNodeIds = (mappingsRes.data ?? []).map(
    (mapping) => mapping.curriculum_node_id,
  );

  if (!curriculumVersion || mappedNodeIds.length === 0) {
    notFound();
  }

  const { data: activeNodes, error: nodesError } = await adminSupabase
    .from("curriculum_nodes")
    .select("id, display_name, parent_node_id")
    .eq("curriculum_version_id", curriculumVersion.id)
    .eq("status", "ACTIVE");

  if (nodesError) {
    throw new Error(`Failed to load curriculum nodes: ${nodesError.message}`);
  }

  const nodeById = new Map<string, CurriculumNodeRow>(
    (activeNodes ?? []).map((node) => [node.id, node]),
  );

  // -------------------------------------------------------
  // Verify the NOTE belongs to Class XII hierarchy and
  // resolve subject name + back navigation
  // -------------------------------------------------------

  let noteSubjectName: string | null = null;
  let noteBackHref = "/learning/class-12/notes";
  let noteBackLabel = "← Back to Class XII Notes";

  for (const chapterId of mappedNodeIds) {
    const chapterNode = nodeById.get(chapterId);
    if (!chapterNode?.parent_node_id) {
      continue;
    }

    const parentNode = nodeById.get(chapterNode.parent_node_id);
    if (!parentNode) {
      continue;
    }

    // Non-Science root subject (e.g., Mathematics -> Chapter -> Note)
    if (
      parentNode.parent_node_id === null &&
      parentNode.display_name.trim().toLowerCase() !== "science"
    ) {
      noteSubjectName = parentNode.display_name.trim();
      noteBackHref = "/learning/class-12/notes";
      noteBackLabel = "← Back to Class XII Notes";
      break;
    }

    // Science branch (Science -> Physics/Chemistry/Biology -> Chapter -> Note)
    if (parentNode.parent_node_id) {
      const grandParentNode = nodeById.get(parentNode.parent_node_id);
      if (
        grandParentNode &&
        grandParentNode.parent_node_id === null &&
        grandParentNode.display_name.trim().toLowerCase() === "science"
      ) {
        const branchName = parentNode.display_name.trim().toLowerCase();
        noteSubjectName = parentNode.display_name.trim();
        noteBackHref = `/learning?subject=${encodeURIComponent(branchName)}`;
        noteBackLabel = `← Back to Class XII ${parentNode.display_name.trim()}`;
        break;
      }
    }
  }

  if (!noteSubjectName) {
    notFound();
  }

  // -------------------------------------------------------
  // PDF source
  // -------------------------------------------------------

  if (noteResource.content_source === "PDF") {
    return (
      <main className="px-6 py-16">
        <div className="mx-auto max-w-5xl">
          <Link
            href={noteBackHref}
            className="mb-8 inline-flex text-sm font-semibold text-blue-700 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300"
          >
            {noteBackLabel}
          </Link>

          <article className="overflow-hidden rounded-3xl border bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <header className="border-b p-8 dark:border-slate-800">
              <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                Class XII · {noteSubjectName} · 2026–27
              </p>

              <h1 className="text-4xl font-bold text-blue-900 dark:text-blue-400">
                {noteResource.title}
              </h1>

              <div className="mt-6 rounded-2xl bg-blue-50 p-5 dark:bg-blue-950/40">
                <p className="text-sm text-slate-700 dark:text-slate-300">
                  This learning resource is available as a PDF document.
                </p>
              </div>
            </header>

            <section className="p-4 sm:p-6">
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
                <iframe
                  src={`/learning/resources/${noteResource.id}/pdf`}
                  title={noteResource.title}
                  className="h-[80vh] min-h-[700px] w-full border-0"
                />
              </div>

              <div className="mt-4 flex justify-end">
                <a
                  href={`/learning/resources/${noteResource.id}/pdf`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-blue-800"
                >
                  Open PDF →
                </a>
              </div>
            </section>
          </article>
        </div>
      </main>
    );
  }

  // -------------------------------------------------------
  // Editor source
  // -------------------------------------------------------

  const publishedContent = await getPublishedResourceContent(noteResource.id);

  // -------------------------------------------------------
  // Resource exists but published content is not available
  // -------------------------------------------------------

  if (!publishedContent) {
    return (
      <main className="px-6 py-16">
        <div className="mx-auto max-w-4xl">
          <Link
            href={noteBackHref}
            className="mb-8 inline-flex text-sm font-semibold text-blue-700 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300"
          >
            {noteBackLabel}
          </Link>

          <div className="rounded-3xl border bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-400">
              Class XII · {noteSubjectName} · 2026–27
            </p>

            <h1 className="text-4xl font-bold text-blue-900 dark:text-blue-400">
              {noteResource.title}
            </h1>

            <div className="mt-6 rounded-2xl bg-slate-50 p-5 dark:bg-slate-800">
              <p className="text-sm leading-7 text-slate-700 dark:text-slate-300">
                The learning content for this resource is currently being
                prepared and will be available soon.
              </p>
            </div>
          </div>
        </div>
      </main>
    );
  }

  // -------------------------------------------------------
  // Render published Editor content
  // -------------------------------------------------------

  return (
    <main className="px-6 py-16">
      <div className="mx-auto max-w-4xl">
        <Link
          href={noteBackHref}
          className="mb-8 inline-flex text-sm font-semibold text-blue-700 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300"
        >
          {noteBackLabel}
        </Link>

        <article className="rounded-3xl border bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <header className="border-b pb-8 dark:border-slate-800">
            <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-400">
              Class XII · {noteSubjectName} · 2026–27
            </p>

            <h1 className="text-4xl font-bold text-blue-900 dark:text-blue-400">
              {noteResource.title}
            </h1>

            <div className="mt-6 rounded-2xl bg-blue-50 p-5 dark:bg-blue-950/40">
              <p className="text-sm text-slate-700 dark:text-slate-300">
                This learning resource is published and available for students.
              </p>
            </div>
          </header>

          <section className="mt-8">
            <ResourceContentPdf
              title={noteResource.title}
              subjectName={noteSubjectName}
            >
              <ResourceContentRenderer content={publishedContent.content_json} />
            </ResourceContentPdf>
          </section>
        </article>
      </div>
    </main>
  );
}