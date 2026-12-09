import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { ALL_SCOPES } from "@/lib/access/access";
import { logResult } from "@/lib/activity-log";
import {
	costCenterForbiddenResponse,
	forbiddenResponse,
	getRouteAccess,
	loadAllowedCostCenters,
	unauthorizedResponse,
} from "@/lib/access/server";
import { canEditReceiptCostCenters } from "@/lib/buchhaltung-werkbereiche";
import { fetchCampaiContactCreditor } from "@/lib/campai-contact-profile";
import { fetchCampaiCostCenters } from "@/lib/campai-cost-centers";
import { mergeCampaiTags } from "@/lib/campai-booking-tags";
import { uploadCampaiReceiptFile } from "@/lib/campai-receipt-files";
import {
	MAX_RECEIPT_TAGS,
	parseReceiptTags,
} from "@/lib/campai-receipts/tags";
import {
	addCampaiReceiptNotes,
	buildCampaiReceiptCreatorNote,
} from "@/lib/campai-receipt-notes";
import { getMemberProfileByUserId } from "@/lib/member-profiles";

const requiredEnv = (name: string) => {
	const value = process.env[name];
	if (!value) {
		throw new Error(`Missing ${name} environment variable.`);
	}
	return value;
};

const compactText = (value: unknown, fallback = "") => {
	if (typeof value !== "string") {
		return fallback;
	}
	const text = value.replace(/\s+/g, " ").trim();
	return text || fallback;
};

const parseDate = (value: unknown): string => {
	if (typeof value !== "string" || !value.trim()) {
		return new Date().toISOString().slice(0, 10);
	}
	const parsed = new Date(value);
	if (Number.isNaN(parsed.getTime())) {
		return new Date().toISOString().slice(0, 10);
	}
	return parsed.toISOString().slice(0, 10);
};

const parseEuroToCents = (value: unknown): number | null => {
	if (typeof value !== "string") {
		return null;
	}
	const trimmed = value.trim();
	if (!/^\d+(,\d{1,2})?$/.test(trimmed)) {
		return null;
	}
	const normalized = trimmed.replace(",", ".");
	const parsed = Number.parseFloat(normalized);
	if (!Number.isFinite(parsed) || parsed <= 0) {
		return null;
	}
	return Math.round(parsed * 100);
};

const parsePositiveInt = (value: unknown): number | null => {
	if (typeof value === "number" && Number.isInteger(value) && value > 0) {
		return value;
	}

	if (typeof value === "string" && /^\d+$/.test(value.trim())) {
		const parsed = Number.parseInt(value, 10);
		return parsed > 0 ? parsed : null;
	}

	return null;
};

const extractId = (payload: unknown): string | null => {
	if (!payload || typeof payload !== "object") {
		return null;
	}
	const record = payload as Record<string, unknown>;
	const direct = record._id ?? record.id ?? record.fileId ?? record.documentId;
	if (typeof direct === "string" && direct.trim()) {
		return direct;
	}

	const data = record.data;
	if (data && typeof data === "object") {
		return extractId(data);
	}

	const result = record.result;
	if (result && typeof result === "object") {
		return extractId(result);
	}

	return null;
};

const IBAN_PATTERN = /^[A-Z]{2}[0-9A-Z]{13,32}$/;

// Einreichen darf jedes Mitglied, über das eine Formular unter
// /account/reimbursement. Der Empfänger entscheidet, was erlaubt ist:
// - eigener Campai-Kreditor (hier serverseitig ermittelt): jede buchbare
//   Kostenstelle;
// - ohne Kreditor: Name und IBAN, Buchung auf den Sammel-Kreditor, die
//   Bankverbindung landet als Campai-Notiz;
// - fremder Kreditor: nur mit Buchhaltung (receipts.edit) für alle gewählten
//   Kostenstellen — sonst ließe sich auf fremde Konten buchen.
export const POST = async (request: NextRequest) => {
	const { supabase, user, access } = await getRouteAccess(request);
	if (!user) {
		return unauthorizedResponse();
	}
	const allowedCostCenters = await loadAllowedCostCenters(
		supabase,
		access,
		"receipts.edit",
	);
	const canBook =
		allowedCostCenters === ALL_SCOPES || allowedCostCenters.length > 0;

	const memberProfile = await getMemberProfileByUserId(supabase, user.id);
	const creatorNote = buildCampaiReceiptCreatorNote({
		user,
		memberProfile,
	});
	let summary = "Rückerstattung";
	const log = (entry: {
		ok: boolean;
		warnings?: (string | undefined)[];
		campaiRef?: string | null;
		detail?: unknown;
	}) =>
		logResult({
			actor: user,
			area: "erstattung",
			action: "reimbursement.create",
			summary,
			...entry,
		});

	try {
		const apiKey = requiredEnv("CAMPAI_API_KEY");
		const organizationId = requiredEnv("CAMPAI_ORGANIZATION_ID");
		const mandateId = requiredEnv("CAMPAI_MANDATE_ID");
		const creditorAccount = Number.parseInt(
			requiredEnv("CAMPAI_CREDITOR_ACCOUNT"),
			10,
		);
		const expenseAccount = Number.parseInt(
			process.env.CAMPAI_EXPENSE_ACCOUNT ?? requiredEnv("CAMPAI_ACCOUNT"),
			10,
		);
		const accountName = compactText(process.env.CAMPAI_ACCOUNT_NAME, "");

		if (!Number.isInteger(expenseAccount) || expenseAccount <= 0) {
			return NextResponse.json(
				{ error: "Invalid CAMPAI_EXPENSE_ACCOUNT/CAMPAI_ACCOUNT" },
				{ status: 500 },
			);
		}

		if (!Number.isInteger(creditorAccount) || creditorAccount <= 0) {
			return NextResponse.json(
				{ error: "Invalid CAMPAI_CREDITOR_ACCOUNT" },
				{ status: 500 },
			);
		}

		const body = (await request.json().catch(() => ({}))) as Record<
			string,
			unknown
		>;

		const tags = mergeCampaiTags(["API"], parseReceiptTags(body.tags)).slice(
			0,
			MAX_RECEIPT_TAGS,
		);
		const betreff = compactText(body.betreff);
		const internalNote = compactText(body.internalNote ?? body.notiz);
		const belegdatum = parseDate(body.belegdatum);
		const bereitsBeglichen = body.bereitsBeglichen === true;
		const empfaengerName = compactText(body.empfaengerName);
		const empfaengerEmail = compactText(body.empfaengerEmail);
		const requestedCreditorAccount =
			typeof body.creditorAccount === "number" && body.creditorAccount > 0
				? body.creditorAccount
				: null;
		const ownCreditor = requestedCreditorAccount
			? await fetchCampaiContactCreditor(
					memberProfile?.campaiContactId,
				).catch(() => null)
			: null;
		const isOwnCreditor =
			requestedCreditorAccount !== null &&
			ownCreditor?.account === requestedCreditorAccount;
		const isForeignCreditor =
			requestedCreditorAccount !== null && !isOwnCreditor;
		// Ohne Kreditor geht die Erstattung über den Sammel-Kreditor.
		const collectiveMode = requestedCreditorAccount === null;

		if (isForeignCreditor && !canBook) {
			return forbiddenResponse(
				"Auf einen fremden Kreditor dürfen nur Buchhalter*innen erstatten.",
			);
		}
		const iban =
			typeof body.iban === "string"
				? body.iban.replace(/\s+/g, "").toUpperCase()
				: "";
		const bic = compactText(body.bic).toUpperCase().slice(0, 11);

		if (collectiveMode) {
			if (!empfaengerName) {
				return NextResponse.json(
					{ error: "Bitte den Namen der Kontoinhaber*in angeben." },
					{ status: 400 },
				);
			}
			if (!IBAN_PATTERN.test(iban)) {
				return NextResponse.json(
					{ error: "Bitte eine gültige IBAN angeben." },
					{ status: 400 },
				);
			}
		}

		if (!betreff) {
			return NextResponse.json(
				{ error: "Bitte einen Betreff angeben." },
				{ status: 400 },
			);
		}

		const rawPositions = Array.isArray(body.positions)
			? (body.positions as Array<Record<string, unknown>>)
			: [];

		const positions = rawPositions
			.map((position) => {
				const positionAmount = parseEuroToCents(position.betragEuro);
				// Vom Nutzer gewählte Kostenstelle ist der Werkbereich/das Projekt
				// (costCenter2). costCenter1 wird – wie bei Einnahme/Ausgabe –
				// fest auf 9 gesetzt.
				const positionCostCenter2 = parsePositiveInt(position.kostenstelle);
				if (!positionAmount || !positionCostCenter2) {
					return null;
				}

				const positionDescription = compactText(position.beschreibung);

				return {
					account: expenseAccount,
					amount: positionAmount,
					description: (positionDescription || betreff).slice(0, 140),
					costCenter1: 9,
					costCenter2: positionCostCenter2,
					dimensions: [],
				};
			})
			.filter((position): position is NonNullable<typeof position> =>
				Boolean(position),
			);

		if (positions.length === 0) {
			return NextResponse.json(
				{
					error:
						"Bitte mindestens eine gültige Position mit Betrag und Kostenstelle angeben.",
				},
				{ status: 400 },
			);
		}

		const positionCostCenters = positions.map(
			(position) => position.costCenter2,
		);
		if (!isForeignCreditor) {
			// An sich selbst darf jede*r auf jede buchbare Kostenstelle erstatten.
			const bookable = new Set(
				(await fetchCampaiCostCenters()).map((option) => Number(option.value)),
			);
			if (!positionCostCenters.every((value) => bookable.has(value))) {
				return forbiddenResponse("Diese Kostenstelle ist nicht buchbar.");
			}
		} else if (
			!canEditReceiptCostCenters(positionCostCenters, allowedCostCenters)
		) {
			return costCenterForbiddenResponse();
		}

		const totalAmountCents = positions.reduce(
			(sum, position) => sum + position.amount,
			0,
		);
		summary = [
			`Rückerstattung ${new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(totalAmountCents / 100)}`,
			empfaengerName ? `an ${empfaengerName}` : "",
			betreff,
		]
			.filter(Boolean)
			.join(" · ");

		const receiptFileBase64 = compactText(body.receiptFileBase64);
		const receiptFileName = compactText(body.receiptFileName, "beleg.dat");
		const receiptFileContentType = compactText(
			body.receiptFileContentType,
			"application/octet-stream",
		);

		if (!receiptFileBase64) {
			return NextResponse.json(
				{ error: "Bitte eine Belegdatei hochladen." },
				{ status: 400 },
			);
		}

		const uploadResult = await uploadCampaiReceiptFile({
			apiKey,
			baseUrl: `https://cloud.campai.com/api/${organizationId}/${mandateId}`,
			fileBase64: receiptFileBase64,
			fileName: receiptFileName,
			fileContentType: receiptFileContentType,
		});

		// Upload-Fehler ist nicht fatal: Der Beleg wird trotzdem (ohne Dateianhang)
		// angelegt und der Nutzer per uploadWarning informiert.
		if (!uploadResult.receiptFileId) {
			console.error(
				"[reimbursement] Campai file upload failed:",
				uploadResult.uploadWarning,
			);
		}

		const receiptFileId = uploadResult.receiptFileId;

		const timeStamp = new Date()
			.toISOString()
			.replace(/[-:TZ.]/g, "")
			.slice(0, 14);
		// Das Formular druckt seine Nummer auf den Eigenbeleg; Campai soll
		// dieselbe tragen. Ältere Clients ohne Nummer bekommen die eigene.
		const clientReceiptNumber = compactText(body.receiptNumber);
		const receiptNumber = /^RR\d{12}$/.test(clientReceiptNumber)
			? clientReceiptNumber
			: `RR-${timeStamp}`.slice(0, 30);

		const description = [betreff]
			.filter(Boolean)
			.join(" | ")
			.slice(0, 140);

		// ── Kreditor-Konto: vom Client übergeben oder Fallback auf Env ──
		const finalCreditorAccount = requestedCreditorAccount ?? creditorAccount;
		const finalAccountName = empfaengerName || accountName;

		const payload: Record<string, unknown> = {
			account: finalCreditorAccount,
			receiptNumber,
			isNet: false,
			totalGrossAmount: totalAmountCents,
			receiptDate: belegdatum,
			dueDate: belegdatum,
			accountName: finalAccountName,
			description,
			refund: false,
			positions,
			tags,
			queueReceiptDocument: false,
			electronic: false,
		};

		if (receiptFileId) {
			payload.receiptFileId = receiptFileId;
			payload.receiptFileName = receiptFileName;
		}

		const response = await fetch(
			`https://cloud.campai.com/api/${organizationId}/${mandateId}/receipts/expense`,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"X-API-Key": apiKey,
				},
				body: JSON.stringify(payload),
			},
		);

		if (!response.ok) {
			const errorBody = await response.text();
			log({
				ok: false,
				detail: { campaiStatus: response.status, campaiError: errorBody, payload },
			});
			return NextResponse.json(
				{ error: errorBody || "Campai request failed." },
				{ status: response.status },
			);
		}

		const dataResponse = (await response.json().catch(() => null)) as
			| Record<string, unknown>
			| null;
		const receiptId = extractId(dataResponse);

		let noteWarning: string | undefined;
		if (!receiptId) {
			noteWarning = "Beleg erstellt, aber Campai hat keine Receipt-ID zurückgegeben – Campai-Notizen konnten nicht angelegt werden.";
		} else {
			const noteResult = await addCampaiReceiptNotes({
				apiKey,
				organizationId,
				mandateId,
				receiptId,
				contents: [
					creatorNote,
					// Ohne Kreditor oder ohne dort hinterlegte IBAN gibt das Formular
					// die Bankverbindung mit.
					IBAN_PATTERN.test(iban)
						? `Erstattung an: ${empfaengerName}, IBAN ${iban}${bic ? `, BIC ${bic}` : ""}`
						: "",
					internalNote,
				],
			});

			if (!noteResult.ok) {
				noteWarning = `Beleg erstellt, aber die Campai-Notizen konnten nicht gespeichert werden: ${noteResult.error}`;
			}
		}

		const warnings = [uploadResult.uploadWarning, noteWarning].filter(Boolean);
		log({ ok: true, warnings, campaiRef: receiptId ?? null });

		return NextResponse.json({
			id: receiptId ?? null,
			uploadWarning: warnings.length > 0 ? warnings.join(" ") : undefined,
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : "Unknown error";
		log({ ok: false, detail: { error: message } });
		return NextResponse.json({ error: message }, { status: 500 });
	}
};
