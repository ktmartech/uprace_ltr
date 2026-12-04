import { adminEventCoverUrl } from "@shared/event-cover";
import { DEFAULT_RULES, type Rules } from "@shared/rules";
import { epochToZonedIsoDate } from "@shared/time";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Check,
	ChevronLeft,
	CircleAlert,
	ExternalLink,
	Eye,
	Lock,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { AuditLogTab } from "@/components/admin/AuditLogTab";
import { BlocksAppealsTab } from "@/components/admin/BlocksAppealsTab";
import {
	type BoardsDraftState,
	BoardsTeamsTab,
	type BoardsValidationResult,
	createDefaultBoardsDraft,
	isDefaultSingleOpenBoard,
	validateAndBuildBoardsPayload,
} from "@/components/admin/BoardsTeamsTab";
import { EventCoverCard } from "@/components/admin/EventCoverCard";
import {
	type EventInfoDraft,
	type EventInfoErrors,
	EventInfoTab,
	validateEventInfoDraft,
} from "@/components/admin/EventInfoTab";
import { MembersTab } from "@/components/admin/MembersTab";
import { OpsHeaderBar } from "@/components/admin/OpsHeaderBar";
import { ReconciliationTab } from "@/components/admin/ReconciliationTab";
import { ReviewQueueTab } from "@/components/admin/ReviewQueueTab";
import {
	extractSportChipsFromRules,
	RulesFormTab,
	syncSportsIntoRules,
	validateRulesDraft,
} from "@/components/admin/RulesFormTab";
import { SuspectsTab } from "@/components/admin/SuspectsTab";
import { ShareEventDialog } from "@/components/events/ShareEventDialog";
import { LoadError, Loading } from "@/components/Status";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Tabs,
	TabsContent,
	TabsCount,
	TabsList,
	TabsTrigger,
} from "@/components/ui/tabs";
import {
	adminCopy,
	notifyAdminToast,
	resolveAdminApiError,
} from "@/copy/admin";
import { membersCopy } from "@/copy/members";
import {
	type AdminEventDetail,
	adminKeys,
	type CreateEventRequest,
	createAdminEvent,
	fetchAdminEventDetail,
	publishAdminEvent,
	putAdminEventBoards,
	removeAdminEventCover,
	type UpdateEventRequest,
	updateAdminEvent,
	uploadAdminEventCover,
} from "@/lib/admin-api";
import { blobToDataUrl } from "@/lib/cover-crop";
import { mapAdminDisplayStatusToPill } from "@/pages/admin/ManageEventsPage";

type AdminEventTabKey =
	| "info"
	| "boards"
	| "rules"
	| "members"
	| "review"
	| "reconciliation"
	| "suspects"
	| "blocks"
	| "audit";

const CONFIG_TABS: readonly AdminEventTabKey[] = ["info", "boards", "rules"];
const ALL_EVENT_TABS: readonly AdminEventTabKey[] = [
	"info",
	"boards",
	"rules",
	"members",
	"review",
	"reconciliation",
	"suspects",
	"blocks",
	"audit",
];

function createInitialInfoDraft(): EventInfoDraft {
	const nowSec = Math.floor(Date.now() / 1000);
	const tz = "Asia/Ho_Chi_Minh";
	return {
		name: "",
		category: "challenge",
		start_date: epochToZonedIsoDate(nowSec, tz),
		end_date: epochToZonedIsoDate(nowSec + 30 * 86_400, tz),
		registration_open_date: "",
		team_lock_date: "",
		grace_hours: "72",
		timezone: tz,
		sports: ["Run", "TrailRun"],
		description: "",
		featured: false,
		published: false,
	};
}

function buildDraftFromDetail(detail: AdminEventDetail): {
	info: EventInfoDraft;
	boards: BoardsDraftState;
	rules: Rules;
} {
	const rules = structuredClone(detail.rules);
	const sports = extractSportChipsFromRules(rules);

	const info: EventInfoDraft = {
		name: detail.name,
		category: detail.category,
		start_date: detail.start_date,
		end_date: detail.end_date,
		registration_open_date: detail.registration_open_date ?? "",
		team_lock_date: detail.team_lock_date ?? "",
		grace_hours: String(detail.grace_hours),
		timezone: detail.timezone,
		sports,
		description: detail.description ?? "",
		featured: detail.featured,
		published: detail.published,
	};

	const boards: BoardsDraftState = {
		boards:
			detail.boards.length > 0
				? detail.boards.map((b) => ({
						key: `bd-${b.id}`,
						slug: b.slug,
						name: b.name,
						format: b.format,
						sex_filter: b.sex_filter,
						goal_km: b.goal_km !== null ? String(b.goal_km) : "",
						goal_days: b.goal_days !== null ? String(b.goal_days) : "",
						participant_count: b.participant_count,
					}))
				: createDefaultBoardsDraft().boards,
		teams: detail.teams.map((t) => ({
			key: `tm-${t.id}`,
			id: t.id,
			name: t.name,
			captain_user_id:
				t.captain_user_id !== null ? String(t.captain_user_id) : "",
			captain_display_name: t.captain_display_name,
			member_count: t.member_count,
		})),
	};

	return { info, boards, rules };
}

function serializeDraftState(
	info: EventInfoDraft,
	boards: BoardsDraftState,
	rules: Rules,
): string {
	return JSON.stringify({ info, boards, rules });
}

function resolveTabKey(
	raw: string | null,
	allowOpsTabs: boolean,
): AdminEventTabKey {
	const allowed = allowOpsTabs ? ALL_EVENT_TABS : CONFIG_TABS;
	if (raw && (allowed as readonly string[]).includes(raw)) {
		return raw as AdminEventTabKey;
	}
	return "info";
}

/**
 * Trang Tạo mới (`/admin/events/new`) và Chỉnh sửa / Vận hành sự kiện (`/admin/events/:id`, `docs/12 §6`, `docs/20 T4.14`).
 */
export function AdminEventPage() {
	const { id } = useParams<{ id?: string }>();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const [searchParams, setSearchParams] = useSearchParams();

	const isCreateMode = !id;
	const eventId = id ? Number(id) : 0;
	const validEventId = Number.isInteger(eventId) && eventId > 0;

	const detailQuery = useQuery({
		queryKey: adminKeys.eventDetail(eventId),
		queryFn: () => fetchAdminEventDetail(eventId),
		enabled: !isCreateMode && validEventId,
	});

	const detail = detailQuery.data ?? null;
	const showOpsTabs = !isCreateMode && Boolean(detail?.published);
	const activeTab = resolveTabKey(searchParams.get("tab"), showOpsTabs);

	const [infoDraft, setInfoDraft] = useState<EventInfoDraft>(
		createInitialInfoDraft,
	);
	const [boardsDraft, setBoardsDraft] = useState<BoardsDraftState>(
		createDefaultBoardsDraft,
	);
	const [rulesDraft, setRulesDraft] = useState<Rules>(() =>
		structuredClone(DEFAULT_RULES),
	);
	const [hydratedSignature, setHydratedSignature] = useState<string | null>(
		() =>
			isCreateMode
				? serializeDraftState(
						createInitialInfoDraft(),
						createDefaultBoardsDraft(),
						DEFAULT_RULES,
					)
				: null,
	);
	const [hydratedEventId, setHydratedEventId] = useState<number | null>(null);

	const [infoErrors, setInfoErrors] = useState<EventInfoErrors>({});
	const [boardsValidation, setBoardsValidation] =
		useState<BoardsValidationResult | null>(null);
	const [rulesErrors, setRulesErrors] = useState<string[]>([]);
	const [saveApiError, setSaveApiError] = useState<string | null>(null);
	const [pendingCover, setPendingCover] = useState<{
		blob: Blob;
		url: string;
	} | null>(null);
	const [isSaving, setIsSaving] = useState(false);

	useEffect(() => {
		if (!isCreateMode && detail && hydratedEventId !== detail.id) {
			const built = buildDraftFromDetail(detail);
			setInfoDraft(built.info);
			setBoardsDraft(built.boards);
			setRulesDraft(built.rules);
			setHydratedSignature(
				serializeDraftState(built.info, built.boards, built.rules),
			);
			setHydratedEventId(detail.id);
			setInfoErrors({});
			setBoardsValidation(null);
			setRulesErrors([]);
			setSaveApiError(null);
		}
	}, [isCreateMode, detail, hydratedEventId]);

	const currentSignature = useMemo(
		() => serializeDraftState(infoDraft, boardsDraft, rulesDraft),
		[infoDraft, boardsDraft, rulesDraft],
	);

	const isDirty =
		hydratedSignature !== null && currentSignature !== hydratedSignature;

	useEffect(() => {
		if (!isDirty) return;
		const handleBeforeUnload = (e: BeforeUnloadEvent) => {
			e.preventDefault();
			e.returnValue = "";
		};
		window.addEventListener("beforeunload", handleBeforeUnload);
		return () => {
			window.removeEventListener("beforeunload", handleBeforeUnload);
		};
	}, [isDirty]);

	const selectTab = (nextTab: AdminEventTabKey) => {
		const nextParams = new URLSearchParams(searchParams);
		nextParams.set("tab", nextTab);
		setSearchParams(nextParams);
	};

	const publishDraftMutation = useMutation({
		mutationFn: async () => {
			if (!detail) return null;
			return publishAdminEvent(detail.id);
		},
		onSuccess: async (updated) => {
			if (!updated) return;
			const built = buildDraftFromDetail(updated);
			setInfoDraft(built.info);
			setBoardsDraft(built.boards);
			setRulesDraft(built.rules);
			setHydratedSignature(
				serializeDraftState(built.info, built.boards, built.rules),
			);
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: adminKeys.eventDetail(updated.id),
				}),
				queryClient.invalidateQueries({ queryKey: ["admin", "events"] }),
			]);
			notifyAdminToast(adminCopy.eventPage.toasts.published);
		},
		onError: (err) => {
			notifyAdminToast(resolveAdminApiError(err), "error");
		},
	});

	// Sự kiện đã có: lưu ảnh ngay, chỉ cập nhật `cover_version` để không đè bản nháp đang sửa
	const coverMutation = useMutation({
		mutationFn: async (image: Blob | null) => {
			if (!detail) return null;
			return image
				? uploadAdminEventCover(detail.id, image)
				: removeAdminEventCover(detail.id);
		},
		onSuccess: async (result, image) => {
			if (!result || !detail) return;
			queryClient.setQueryData<AdminEventDetail>(
				adminKeys.eventDetail(detail.id),
				(prev) =>
					prev ? { ...prev, cover_version: result.cover_version } : prev,
			);
			await queryClient.invalidateQueries({ queryKey: ["events"] });
			notifyAdminToast(image ? adminCopy.cover.saved : adminCopy.cover.removed);
		},
		onError: (err) => {
			notifyAdminToast(resolveAdminApiError(err), "error");
		},
	});

	const handleCoverPick = async (blob: Blob) => {
		if (isCreateMode) {
			setPendingCover({ blob, url: await blobToDataUrl(blob) });
			return;
		}
		coverMutation.mutate(blob);
	};

	const handleCoverRemove = () => {
		if (isCreateMode) setPendingCover(null);
		else coverMutation.mutate(null);
	};

	const handleInfoChange = (nextInfo: EventInfoDraft) => {
		const sportsChanged =
			nextInfo.sports.join(",") !== infoDraft.sports.join(",");
		setInfoDraft(nextInfo);
		if (sportsChanged) {
			setRulesDraft((prev) => syncSportsIntoRules(prev, nextInfo.sports));
		}
		if (Object.keys(infoErrors).length > 0) {
			setInfoErrors({});
		}
		if (saveApiError) setSaveApiError(null);
	};

	const handleBoardsChange = (nextBoards: BoardsDraftState) => {
		setBoardsDraft(nextBoards);
		if (boardsValidation) setBoardsValidation(null);
		if (saveApiError) setSaveApiError(null);
	};

	const handleRulesChange = (nextRules: Rules) => {
		setRulesDraft(nextRules);
		if (rulesErrors.length > 0) setRulesErrors([]);
		if (saveApiError) setSaveApiError(null);
	};

	const handleResetRulesDefault = () => {
		const fresh = syncSportsIntoRules(
			structuredClone(DEFAULT_RULES),
			infoDraft.sports,
		);
		setRulesDraft(fresh);
		setRulesErrors([]);
		if (saveApiError) setSaveApiError(null);
	};

	const handleSave = async (publishNowOverride?: boolean) => {
		if (isSaving) return;
		setSaveApiError(null);

		// 1. Kiểm tra tab Thông tin sự kiện trước
		const nextInfoErrors = validateEventInfoDraft(infoDraft);
		if (Object.keys(nextInfoErrors).length > 0) {
			setInfoErrors(nextInfoErrors);
			selectTab("info");
			return;
		}
		setInfoErrors({});

		// 2. Kiểm tra tab Bảng thi đấu & Đội
		const nextBoardsValidation = validateAndBuildBoardsPayload(boardsDraft);
		if (!nextBoardsValidation.valid || !nextBoardsValidation.payload) {
			setBoardsValidation(nextBoardsValidation);
			selectTab("boards");
			return;
		}
		setBoardsValidation(null);

		// 3. Kiểm tra tab Cấu hình luật
		const effectiveRules = syncSportsIntoRules(rulesDraft, infoDraft.sports);
		const nextRulesErrors = validateRulesDraft(effectiveRules);
		if (nextRulesErrors.length > 0) {
			setRulesErrors(nextRulesErrors);
			selectTab("rules");
			return;
		}
		setRulesErrors([]);

		const boardsPayload = nextBoardsValidation.payload;
		const hasTeamBoard = boardsPayload.boards.some((b) => b.format === "team");

		setIsSaving(true);
		try {
			if (isCreateMode) {
				const shouldPublish =
					publishNowOverride !== undefined
						? publishNowOverride
						: infoDraft.published;

				const createBody: CreateEventRequest = {
					name: infoDraft.name.trim(),
					description:
						infoDraft.description.trim().length > 0
							? infoDraft.description.trim()
							: null,
					category: infoDraft.category,
					timezone: infoDraft.timezone.trim(),
					start_date: infoDraft.start_date.trim(),
					end_date: infoDraft.end_date.trim(),
					registration_open_date:
						infoDraft.registration_open_date.trim().length > 0
							? infoDraft.registration_open_date.trim()
							: null,
					team_lock_date:
						infoDraft.team_lock_date.trim().length > 0
							? infoDraft.team_lock_date.trim()
							: null,
					grace_hours: Number(infoDraft.grace_hours),
					has_teams: hasTeamBoard || boardsPayload.teams.length > 0,
					featured: infoDraft.featured,
					publish_now: shouldPublish,
					sports: infoDraft.sports,
					rules: effectiveRules,
					...(boardsPayload.teams.length > 0
						? { teams: boardsPayload.teams }
						: {}),
				};

				const created = await createAdminEvent(createBody);

				if (!isDefaultSingleOpenBoard(boardsDraft)) {
					await putAdminEventBoards(created.id, boardsPayload);
				}

				if (pendingCover) {
					await uploadAdminEventCover(created.id, pendingCover.blob).catch(
						() => {
							notifyAdminToast(
								adminCopy.cover.uploadAfterCreateFailed,
								"error",
							);
						},
					);
					setPendingCover(null);
				}

				await queryClient.invalidateQueries({ queryKey: adminKeys.all });
				notifyAdminToast(
					shouldPublish
						? adminCopy.eventPage.toasts.createdAndPublished
						: adminCopy.eventPage.toasts.created,
				);
				navigate(`/admin/events/${created.id}`);
				return;
			}

			if (!detail) return;

			const isPublishLocked =
				detail.blocked_at !== null ||
				detail.status === "running" ||
				detail.status === "grace" ||
				detail.status === "awaiting_finalize" ||
				detail.status === "finalized";

			const updateBody: UpdateEventRequest = {
				name: infoDraft.name.trim(),
				description:
					infoDraft.description.trim().length > 0
						? infoDraft.description.trim()
						: null,
				category: infoDraft.category,
				timezone: infoDraft.timezone.trim(),
				start_date: infoDraft.start_date.trim(),
				end_date: infoDraft.end_date.trim(),
				registration_open_date:
					infoDraft.registration_open_date.trim().length > 0
						? infoDraft.registration_open_date.trim()
						: null,
				team_lock_date:
					infoDraft.team_lock_date.trim().length > 0
						? infoDraft.team_lock_date.trim()
						: null,
				grace_hours: Number(infoDraft.grace_hours),
				has_teams: hasTeamBoard || boardsPayload.teams.length > 0,
				featured: infoDraft.featured,
				...(!isPublishLocked ? { published: infoDraft.published } : {}),
				sports: infoDraft.sports,
				rules: effectiveRules,
			};

			await updateAdminEvent(detail.id, updateBody);

			const initialBoardsSnap = JSON.stringify(
				buildDraftFromDetail(detail).boards,
			);
			if (JSON.stringify(boardsDraft) !== initialBoardsSnap) {
				await putAdminEventBoards(detail.id, boardsPayload);
			}

			const refreshed = await fetchAdminEventDetail(detail.id);
			queryClient.setQueryData(adminKeys.eventDetail(detail.id), refreshed);
			const synced = buildDraftFromDetail(refreshed);
			setInfoDraft(synced.info);
			setBoardsDraft(synced.boards);
			setRulesDraft(synced.rules);
			setHydratedSignature(
				serializeDraftState(synced.info, synced.boards, synced.rules),
			);

			await Promise.all([
				queryClient.invalidateQueries({ queryKey: ["admin", "events"] }),
				queryClient.invalidateQueries({
					queryKey: ["admin", "eventAudit", detail.id],
				}),
			]);

			notifyAdminToast(adminCopy.eventPage.toasts.saved);
		} catch (err) {
			setSaveApiError(resolveAdminApiError(err));
		} finally {
			setIsSaving(false);
		}
	};

	if (!isCreateMode && !validEventId) {
		return <LoadError />;
	}

	if (!isCreateMode && detailQuery.isPending) {
		return <Loading />;
	}

	if (!isCreateMode && (detailQuery.isError || !detail)) {
		return <LoadError />;
	}

	const isFinalized = detail?.status === "finalized";
	const isPublishToggleDisabled = Boolean(
		detail &&
			(detail.blocked_at !== null ||
				detail.status === "running" ||
				detail.status === "grace" ||
				detail.status === "awaiting_finalize" ||
				detail.status === "finalized"),
	);
	const eventStarted = Boolean(
		detail && detail.status !== "draft" && detail.status !== "upcoming",
	);
	const isConfigTab =
		activeTab === "info" || activeTab === "boards" || activeTab === "rules";
	const showStickySaveBar = isConfigTab && !isFinalized;

	return (
		<div className={showStickySaveBar ? "space-y-5 pb-24" : "space-y-5"}>
			<div>
				<Button variant="ghost" size="sm" asChild className="-ml-2 mb-2">
					<Link to="/admin/events">
						<ChevronLeft aria-hidden />
						<span>{adminCopy.eventPage.backToList}</span>
					</Link>
				</Button>

				<div className="flex flex-wrap items-start justify-between gap-4">
					<div>
						<div className="flex flex-wrap items-center gap-2.5">
							<h1 className="font-display text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
								{isCreateMode
									? adminCopy.eventPage.createHeading
									: detail?.name}
							</h1>
							{detail && (
								<StatusPill
									status={mapAdminDisplayStatusToPill(detail.display_status)}
								>
									{adminCopy.statusLabels[detail.display_status]}
								</StatusPill>
							)}
						</div>
						<p className="mt-1 text-sm text-ink-muted">
							{isCreateMode
								? adminCopy.eventPage.createSubtitle
								: adminCopy.eventPage.editSubtitle}
						</p>
					</div>

					{!isCreateMode && detail && (
						<div className="flex flex-wrap items-center gap-2">
							{!detail.published && detail.blocked_at === null && (
								<Button
									variant="primary"
									size="sm"
									disabled={publishDraftMutation.isPending}
									onClick={() => publishDraftMutation.mutate()}
								>
									<Eye aria-hidden />
									<span>
										{publishDraftMutation.isPending
											? adminCopy.eventPage.publishingDraftCta
											: adminCopy.eventPage.publishDraftCta}
									</span>
								</Button>
							)}

							{detail.published && detail.blocked_at === null && (
								<ShareEventDialog slug={detail.slug} eventName={detail.name} />
							)}

							{detail.published && detail.blocked_at === null && (
								<Button variant="outline" size="sm" asChild>
									<Link to={`/events/${encodeURIComponent(detail.slug)}`}>
										<ExternalLink aria-hidden />
										<span>{adminCopy.eventPage.viewPublicCta}</span>
									</Link>
								</Button>
							)}
						</div>
					)}
				</div>

				{detail && isFinalized && (
					<div
						role="note"
						className="mt-4 flex items-start gap-2 rounded-lg border border-border bg-subtle p-3.5 text-xs font-medium text-ink-2"
					>
						<Lock aria-hidden className="mt-0.5 size-4 shrink-0 text-ink" />
						<span>{adminCopy.eventPage.finalizedNotice}</span>
					</div>
				)}

				{detail && detail.blocked_at !== null && (
					<div
						role="note"
						className="mt-4 flex items-start gap-2 rounded-lg border border-danger-border bg-danger-bg p-3.5 text-xs font-medium text-danger-text"
					>
						<CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
						<span>
							{adminCopy.eventPage.lockedNotice(detail.blocked_reason)}
						</span>
					</div>
				)}

				{detail?.published && <OpsHeaderBar event={detail} />}
			</div>

			<Tabs
				value={activeTab}
				onValueChange={(val) => selectTab(resolveTabKey(val, showOpsTabs))}
			>
				<TabsList aria-label={adminCopy.eventPage.tabsAriaLabel}>
					<TabsTrigger value="info">
						{adminCopy.eventPage.tabs.info}
					</TabsTrigger>
					<TabsTrigger value="boards">
						<span>{adminCopy.eventPage.tabs.boards}</span>
						<TabsCount>{boardsDraft.boards.length}</TabsCount>
					</TabsTrigger>
					<TabsTrigger value="rules">
						{adminCopy.eventPage.tabs.rules}
					</TabsTrigger>

					{showOpsTabs && detail && (
						<>
							<TabsTrigger value="members">
								<span>{membersCopy.members.tab}</span>
							</TabsTrigger>
							<TabsTrigger value="review">
								<span>{adminCopy.eventPage.tabs.review}</span>
								<TabsCount>{detail.counts.review}</TabsCount>
							</TabsTrigger>
							<TabsTrigger value="reconciliation">
								<span>{adminCopy.eventPage.tabs.reconciliation}</span>
							</TabsTrigger>
							<TabsTrigger value="suspects">
								<span>{adminCopy.eventPage.tabs.suspects}</span>
								<TabsCount>{detail.counts.suspects}</TabsCount>
							</TabsTrigger>
							<TabsTrigger value="blocks">
								<span>{adminCopy.eventPage.tabs.blocks}</span>
								<TabsCount>
									{detail.counts.blocks + detail.counts.appeals}
								</TabsCount>
							</TabsTrigger>
							<TabsTrigger value="audit">
								<span>{adminCopy.eventPage.tabs.audit}</span>
								<TabsCount>{detail.counts.audit}</TabsCount>
							</TabsTrigger>
						</>
					)}
				</TabsList>

				<TabsContent value="info">
					<EventInfoTab
						draft={infoDraft}
						onChange={handleInfoChange}
						errors={infoErrors}
						slug={detail?.slug ?? null}
						isCreateMode={isCreateMode}
						publishToggleDisabled={isPublishToggleDisabled}
						readOnly={Boolean(isFinalized)}
						coverSlot={
							<EventCoverCard
								previewUrl={
									isCreateMode
										? (pendingCover?.url ?? null)
										: detail?.cover_version
											? adminEventCoverUrl(detail.id, detail.cover_version)
											: null
								}
								pendingCreate={isCreateMode}
								busy={coverMutation.isPending || isSaving}
								readOnly={Boolean(isFinalized)}
								onPick={(blob) => void handleCoverPick(blob)}
								onRemove={handleCoverRemove}
							/>
						}
					/>
				</TabsContent>

				<TabsContent value="boards">
					<BoardsTeamsTab
						draft={boardsDraft}
						onChange={handleBoardsChange}
						validation={boardsValidation}
						eventStarted={eventStarted}
						readOnly={Boolean(isFinalized)}
					/>
				</TabsContent>

				<TabsContent value="rules">
					<RulesFormTab
						rules={rulesDraft}
						onChange={handleRulesChange}
						onResetDefault={handleResetRulesDefault}
						errors={rulesErrors}
						readOnly={Boolean(isFinalized)}
					/>
				</TabsContent>

				{showOpsTabs && detail && (
					<>
						<TabsContent value="members">
							<MembersTab
								key={detail.id}
								eventId={detail.id}
								timezone={detail.timezone}
								isFinalized={isFinalized}
							/>
						</TabsContent>
						<TabsContent value="review">
							<ReviewQueueTab
								eventId={detail.id}
								eventSlug={detail.slug}
								timezone={detail.timezone}
								isFinalized={isFinalized}
							/>
						</TabsContent>
						<TabsContent value="reconciliation">
							<ReconciliationTab
								key={detail.id}
								eventId={detail.id}
								timezone={detail.timezone}
								isFinalized={isFinalized}
							/>
						</TabsContent>
						<TabsContent value="suspects">
							<SuspectsTab
								eventId={detail.id}
								timezone={detail.timezone}
								isFinalized={isFinalized}
							/>
						</TabsContent>
						<TabsContent value="blocks">
							<BlocksAppealsTab
								eventId={detail.id}
								timezone={detail.timezone}
								isFinalized={isFinalized}
							/>
						</TabsContent>
						<TabsContent value="audit">
							<AuditLogTab eventId={detail.id} timezone={detail.timezone} />
						</TabsContent>
					</>
				)}
			</Tabs>

			{/* Thanh lưu cố định ở cuối trang — chỉ hiển thị trên 3 tab cấu hình khi chưa chốt giải */}
			{showStickySaveBar && (
				<div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 py-3 shadow-md backdrop-blur-md">
					<div className="mx-auto flex w-full max-w-[var(--container-max)] flex-wrap items-center justify-between gap-3 md:px-6">
						<div className="min-w-0 flex-1">
							{saveApiError ? (
								<p
									role="alert"
									className="flex items-center gap-2 text-xs font-semibold text-danger-text"
								>
									<CircleAlert aria-hidden className="size-4 shrink-0" />
									<span>{saveApiError}</span>
								</p>
							) : (
								<p className="text-xs font-medium text-ink-muted">
									{isDirty
										? adminCopy.eventPage.saveBar.unsavedHint
										: adminCopy.eventPage.saveBar.readyHint}
								</p>
							)}
						</div>

						<div className="flex flex-wrap items-center gap-2">
							<Button variant="outline" size="sm" disabled={isSaving} asChild>
								<Link to="/admin/events">{adminCopy.common.cancel}</Link>
							</Button>

							{isCreateMode ? (
								<>
									<Button
										variant="outline"
										size="sm"
										disabled={isSaving}
										onClick={() => void handleSave(false)}
									>
										{isSaving
											? adminCopy.common.saving
											: adminCopy.eventPage.saveBar.createDraftCta}
									</Button>
									<Button
										variant="primary"
										size="sm"
										disabled={isSaving}
										onClick={() => void handleSave(true)}
									>
										<Check aria-hidden />
										<span>
											{isSaving
												? adminCopy.common.saving
												: adminCopy.eventPage.saveBar.createAndPublishCta}
										</span>
									</Button>
								</>
							) : (
								<Button
									variant="primary"
									size="sm"
									disabled={isSaving}
									onClick={() => void handleSave()}
								>
									<Check aria-hidden />
									<span>
										{isSaving
											? adminCopy.common.saving
											: adminCopy.eventPage.saveBar.saveChangesCta}
									</span>
								</Button>
							)}
						</div>
					</div>
				</div>
			)}
		</div>
	);
}
