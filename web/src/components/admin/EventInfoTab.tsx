import type { EventCategory } from "@shared/events";
import { isoDateSchema } from "@shared/primitives";
import { ianaTimeZoneSchema } from "@shared/time";
import { Check, CircleAlert, Lock } from "lucide-react";
import { type ReactNode, useId } from "react";
import { Badge } from "@/components/ui/badge";
import { adminCopy } from "@/copy/admin";
import { cn } from "@/lib/utils";

export interface EventInfoDraft {
	name: string;
	category: EventCategory;
	start_date: string;
	end_date: string;
	registration_open_date: string;
	team_lock_date: string;
	grace_hours: string;
	timezone: string;
	sports: string[];
	description: string;
	featured: boolean;
	published: boolean;
}

export type EventInfoFieldKey =
	| "name"
	| "start_date"
	| "end_date"
	| "registration_open_date"
	| "team_lock_date"
	| "grace_hours"
	| "timezone"
	| "sports";

export type EventInfoErrors = Partial<Record<EventInfoFieldKey, string>>;

export function validateEventInfoDraft(draft: EventInfoDraft): EventInfoErrors {
	const errors: EventInfoErrors = {};
	const trimmedName = draft.name.trim();
	if (trimmedName.length < 5) {
		errors.name = adminCopy.infoTab.validation.nameMin;
	} else if (trimmedName.length > 120) {
		errors.name = adminCopy.infoTab.validation.nameMax;
	}

	const startValid = isoDateSchema.safeParse(draft.start_date.trim()).success;
	const endValid = isoDateSchema.safeParse(draft.end_date.trim()).success;
	if (!startValid) {
		errors.start_date = adminCopy.infoTab.validation.startDateRequired;
	}
	if (!endValid) {
		errors.end_date = adminCopy.infoTab.validation.endDateRequired;
	} else if (startValid && draft.end_date.trim() < draft.start_date.trim()) {
		errors.end_date = adminCopy.infoTab.validation.endBeforeStart;
	}

	if (
		draft.registration_open_date.trim().length > 0 &&
		!isoDateSchema.safeParse(draft.registration_open_date.trim()).success
	) {
		errors.registration_open_date = adminCopy.infoTab.validation.regDateInvalid;
	}

	if (
		draft.team_lock_date.trim().length > 0 &&
		!isoDateSchema.safeParse(draft.team_lock_date.trim()).success
	) {
		errors.team_lock_date = adminCopy.infoTab.validation.teamLockDateInvalid;
	}

	const graceNum = Number(draft.grace_hours);
	if (
		draft.grace_hours.trim().length === 0 ||
		!Number.isInteger(graceNum) ||
		graceNum < 0 ||
		graceNum > 720
	) {
		errors.grace_hours = adminCopy.infoTab.validation.graceHoursInvalid;
	}

	if (!ianaTimeZoneSchema.safeParse(draft.timezone.trim()).success) {
		errors.timezone = adminCopy.infoTab.validation.timezoneInvalid;
	}

	if (draft.sports.length === 0) {
		errors.sports = adminCopy.infoTab.validation.sportsMin;
	}

	return errors;
}

export interface EventInfoTabProps {
	draft: EventInfoDraft;
	onChange: (next: EventInfoDraft) => void;
	errors: EventInfoErrors;
	slug: string | null;
	isCreateMode: boolean;
	publishToggleDisabled?: boolean;
	readOnly?: boolean;
	coverSlot?: ReactNode;
}

/**
 * Tab cấu hình thông tin cơ bản, thời gian, bộ môn và hiển thị sự kiện (`docs/12 §6.1`).
 */
export function EventInfoTab({
	draft,
	onChange,
	errors,
	slug,
	isCreateMode,
	publishToggleDisabled = false,
	readOnly = false,
	coverSlot,
}: EventInfoTabProps) {
	const nameId = useId();
	const catId = useId();
	const descId = useId();
	const startId = useId();
	const endId = useId();
	const regId = useId();
	const teamLockId = useId();
	const graceId = useId();
	const tzId = useId();
	const publishId = useId();
	const featuredId = useId();

	const update = <K extends keyof EventInfoDraft>(
		key: K,
		value: EventInfoDraft[K],
	) => {
		onChange({ ...draft, [key]: value });
	};

	const toggleSport = (sportValue: string) => {
		if (readOnly) return;
		const exists = draft.sports.includes(sportValue);
		const nextSports = exists
			? draft.sports.filter((s) => s !== sportValue)
			: [...draft.sports, sportValue];
		update("sports", nextSports);
	};

	const presetTzValues = new Set<string>(
		adminCopy.infoTab.timezones.map((t) => t.value),
	);

	return (
		<div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
			<div className="space-y-6">
				{/* Thẻ 1: Thông tin cơ bản */}
				<section className="rounded-xl border border-border bg-surface p-5 shadow-xs">
					<h2 className="text-base font-extrabold text-ink">
						{adminCopy.infoTab.basicCardTitle}
					</h2>

					<div className="mt-4 flex flex-col gap-4">
						<div className="flex flex-col gap-1.5">
							<label htmlFor={nameId} className="text-xs font-bold text-ink">
								{adminCopy.infoTab.nameLabel}
							</label>
							<input
								id={nameId}
								type="text"
								maxLength={120}
								disabled={readOnly}
								value={draft.name}
								onChange={(e) => update("name", e.target.value)}
								aria-invalid={Boolean(errors.name)}
								placeholder={adminCopy.infoTab.namePlaceholder}
								className={cn(
									"h-10 w-full rounded-md border bg-surface px-3 text-sm text-ink placeholder:text-ink-faint disabled:opacity-50",
									errors.name ? "border-danger-border" : "border-border",
								)}
							/>
							{errors.name ? (
								<p
									role="alert"
									className="flex items-center gap-1.5 text-xs font-semibold text-danger-text"
								>
									<CircleAlert aria-hidden className="size-3.5 shrink-0" />
									<span>{errors.name}</span>
								</p>
							) : (
								<span className="text-xs text-ink-muted">
									{adminCopy.infoTab.nameHelp}
								</span>
							)}
						</div>

						{/* Slug chỉ đọc (BR: không cho nhập hoặc sửa tay) */}
						<div className="flex flex-col gap-1.5">
							<span className="text-xs font-bold text-ink">
								{adminCopy.infoTab.slugLabel}
							</span>
							{slug ? (
								<div className="flex flex-wrap items-center gap-2 rounded-md border border-border-subtle bg-subtle px-3 py-2">
									<Badge variant="neutral" className="tabular-nums">
										<Lock aria-hidden />
										<span>{slug}</span>
									</Badge>
									<span className="text-xs text-ink-muted">
										{adminCopy.infoTab.slugEditHelp}
									</span>
								</div>
							) : (
								<p className="rounded-md border border-border-subtle bg-subtle px-3 py-2 text-xs leading-relaxed text-ink-2">
									{adminCopy.infoTab.slugCreateNotice}
								</p>
							)}
						</div>

						<div className="flex flex-col gap-1.5">
							<label htmlFor={catId} className="text-xs font-bold text-ink">
								{adminCopy.infoTab.categoryLabel}
							</label>
							<select
								id={catId}
								disabled={readOnly}
								value={draft.category}
								onChange={(e) =>
									update("category", e.target.value as EventCategory)
								}
								className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm font-medium text-ink disabled:opacity-50"
							>
								<option value="challenge">
									{adminCopy.categories.challenge}
								</option>
								<option value="team_battle">
									{adminCopy.categories.team_battle}
								</option>
								<option value="distance">
									{adminCopy.categories.distance}
								</option>
							</select>
						</div>

						<div className="flex flex-col gap-1.5">
							<label htmlFor={descId} className="text-xs font-bold text-ink">
								{adminCopy.infoTab.descriptionLabel}
							</label>
							<textarea
								id={descId}
								rows={4}
								maxLength={4000}
								disabled={readOnly}
								value={draft.description}
								onChange={(e) => update("description", e.target.value)}
								placeholder={adminCopy.infoTab.descriptionPlaceholder}
								className="w-full rounded-md border border-border bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-ink-faint disabled:opacity-50"
							/>
						</div>
					</div>
				</section>

				{coverSlot}

				{/* Thẻ 2: Thời gian & bộ môn */}
				<section className="rounded-xl border border-border bg-surface p-5 shadow-xs">
					<h2 className="text-base font-extrabold text-ink">
						{adminCopy.infoTab.scheduleCardTitle}
					</h2>

					<div className="mt-4 flex flex-col gap-4">
						<div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
							<div className="flex flex-col gap-1.5">
								<label htmlFor={startId} className="text-xs font-bold text-ink">
									{adminCopy.infoTab.startDateLabel}
								</label>
								<input
									id={startId}
									type="date"
									disabled={readOnly}
									value={draft.start_date}
									onChange={(e) => update("start_date", e.target.value)}
									aria-invalid={Boolean(errors.start_date)}
									className={cn(
										"h-10 w-full rounded-md border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50",
										errors.start_date
											? "border-danger-border"
											: "border-border",
									)}
								/>
								{errors.start_date && (
									<p
										role="alert"
										className="text-xs font-semibold text-danger-text"
									>
										{errors.start_date}
									</p>
								)}
							</div>

							<div className="flex flex-col gap-1.5">
								<label htmlFor={endId} className="text-xs font-bold text-ink">
									{adminCopy.infoTab.endDateLabel}
								</label>
								<input
									id={endId}
									type="date"
									disabled={readOnly}
									value={draft.end_date}
									onChange={(e) => update("end_date", e.target.value)}
									aria-invalid={Boolean(errors.end_date)}
									className={cn(
										"h-10 w-full rounded-md border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50",
										errors.end_date ? "border-danger-border" : "border-border",
									)}
								/>
								{errors.end_date && (
									<p
										role="alert"
										className="text-xs font-semibold text-danger-text"
									>
										{errors.end_date}
									</p>
								)}
							</div>
						</div>

						<div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
							<div className="flex flex-col gap-1.5">
								<label htmlFor={regId} className="text-xs font-bold text-ink">
									{adminCopy.infoTab.regOpenDateLabel}
								</label>
								<input
									id={regId}
									type="date"
									disabled={readOnly}
									value={draft.registration_open_date}
									onChange={(e) =>
										update("registration_open_date", e.target.value)
									}
									aria-invalid={Boolean(errors.registration_open_date)}
									className={cn(
										"h-10 w-full rounded-md border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50",
										errors.registration_open_date
											? "border-danger-border"
											: "border-border",
									)}
								/>
								{errors.registration_open_date ? (
									<p
										role="alert"
										className="text-xs font-semibold text-danger-text"
									>
										{errors.registration_open_date}
									</p>
								) : (
									<span className="text-xs text-ink-muted">
										{adminCopy.infoTab.regOpenDateHelp}
									</span>
								)}
							</div>

							<div className="flex flex-col gap-1.5">
								<label
									htmlFor={teamLockId}
									className="text-xs font-bold text-ink"
								>
									{adminCopy.infoTab.teamLockDateLabel}
								</label>
								<input
									id={teamLockId}
									type="date"
									disabled={readOnly}
									value={draft.team_lock_date}
									onChange={(e) => update("team_lock_date", e.target.value)}
									aria-invalid={Boolean(errors.team_lock_date)}
									className={cn(
										"h-10 w-full rounded-md border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50",
										errors.team_lock_date
											? "border-danger-border"
											: "border-border",
									)}
								/>
								{errors.team_lock_date ? (
									<p
										role="alert"
										className="text-xs font-semibold text-danger-text"
									>
										{errors.team_lock_date}
									</p>
								) : (
									<span className="text-xs text-ink-muted">
										{adminCopy.infoTab.teamLockDateHelp}
									</span>
								)}
							</div>
						</div>

						<div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
							<div className="flex flex-col gap-1.5">
								<label htmlFor={graceId} className="text-xs font-bold text-ink">
									{adminCopy.infoTab.graceHoursLabel}
								</label>
								<input
									id={graceId}
									type="number"
									min={0}
									max={720}
									step={1}
									disabled={readOnly}
									value={draft.grace_hours}
									onChange={(e) => update("grace_hours", e.target.value)}
									aria-invalid={Boolean(errors.grace_hours)}
									className={cn(
										"h-10 w-full rounded-md border bg-surface px-3 text-sm text-ink tabular-nums disabled:opacity-50",
										errors.grace_hours
											? "border-danger-border"
											: "border-border",
									)}
								/>
								{errors.grace_hours ? (
									<p
										role="alert"
										className="text-xs font-semibold text-danger-text"
									>
										{errors.grace_hours}
									</p>
								) : (
									<span className="text-xs text-ink-muted">
										{adminCopy.infoTab.graceHoursHelp}
									</span>
								)}
							</div>

							<div className="flex flex-col gap-1.5">
								<label htmlFor={tzId} className="text-xs font-bold text-ink">
									{adminCopy.infoTab.timezoneLabel}
								</label>
								<select
									id={tzId}
									disabled={readOnly}
									value={draft.timezone}
									onChange={(e) => update("timezone", e.target.value)}
									aria-invalid={Boolean(errors.timezone)}
									className={cn(
										"h-10 w-full rounded-md border bg-surface px-3 text-sm font-medium text-ink disabled:opacity-50",
										errors.timezone ? "border-danger-border" : "border-border",
									)}
								>
									{!presetTzValues.has(draft.timezone) && (
										<option value={draft.timezone}>{draft.timezone}</option>
									)}
									{adminCopy.infoTab.timezones.map((tz) => (
										<option key={tz.value} value={tz.value}>
											{tz.label}
										</option>
									))}
								</select>
								{errors.timezone && (
									<p
										role="alert"
										className="text-xs font-semibold text-danger-text"
									>
										{errors.timezone}
									</p>
								)}
							</div>
						</div>

						{/* Chip chọn bộ môn */}
						<fieldset className="flex flex-col gap-2">
							<legend className="text-xs font-bold text-ink">
								{adminCopy.infoTab.sportsLabel}
							</legend>
							<div className="mt-1 flex flex-wrap gap-2">
								{adminCopy.infoTab.sportChips.map((chip) => {
									const selected = draft.sports.includes(chip.value);
									return (
										<button
											key={chip.value}
											type="button"
											disabled={readOnly}
											aria-pressed={selected}
											onClick={() => toggleSport(chip.value)}
											className={cn(
												"inline-flex items-center gap-1.5 rounded-pill border px-3 py-1.5 text-xs font-semibold transition-colors duration-[var(--duration-fast)] disabled:opacity-50",
												selected
													? "border-brand-600 bg-tint text-brand-text"
													: "border-border bg-surface text-ink-2 hover:bg-subtle",
											)}
										>
											{selected && (
												<Check aria-hidden className="size-3.5 shrink-0" />
											)}
											<span>{chip.label}</span>
										</button>
									);
								})}
							</div>
							{errors.sports && (
								<p
									role="alert"
									className="flex items-center gap-1.5 text-xs font-semibold text-danger-text"
								>
									<CircleAlert aria-hidden className="size-3.5 shrink-0" />
									<span>{errors.sports}</span>
								</p>
							)}
						</fieldset>
					</div>
				</section>
			</div>

			{/* Cột phụ: Hiển thị & Công bố */}
			<aside className="space-y-4">
				<section className="rounded-xl border border-border bg-surface p-5 shadow-xs">
					<h2 className="text-base font-extrabold text-ink">
						{adminCopy.infoTab.visibilityCardTitle}
					</h2>

					<div className="mt-4 space-y-3.5">
						<div className="flex items-start justify-between gap-3 rounded-lg border border-border-subtle bg-subtle p-3.5">
							<div>
								<label
									htmlFor={publishId}
									className="text-sm font-bold text-ink"
								>
									{isCreateMode
										? adminCopy.infoTab.publishCreateLabel
										: adminCopy.infoTab.publishEditLabel}
								</label>
								<p className="mt-0.5 text-xs text-ink-muted">
									{publishToggleDisabled
										? adminCopy.infoTab.publishLockedHelp
										: isCreateMode
											? adminCopy.infoTab.publishCreateHelp
											: adminCopy.infoTab.publishEditHelp}
								</p>
							</div>
							<input
								id={publishId}
								type="checkbox"
								checked={draft.published}
								disabled={readOnly || publishToggleDisabled}
								onChange={(e) => update("published", e.target.checked)}
								className="mt-1 size-4 shrink-0 accent-brand-600 disabled:opacity-50"
							/>
						</div>

						<div className="flex items-start justify-between gap-3 rounded-lg border border-border-subtle bg-subtle p-3.5">
							<div>
								<label
									htmlFor={featuredId}
									className="text-sm font-bold text-ink"
								>
									{adminCopy.infoTab.featuredLabel}
								</label>
								<p className="mt-0.5 text-xs text-ink-muted">
									{adminCopy.infoTab.featuredHelp}
								</p>
							</div>
							<input
								id={featuredId}
								type="checkbox"
								checked={draft.featured}
								disabled={readOnly}
								onChange={(e) => update("featured", e.target.checked)}
								className="mt-1 size-4 shrink-0 accent-brand-600 disabled:opacity-50"
							/>
						</div>
					</div>
				</section>
			</aside>
		</div>
	);
}
