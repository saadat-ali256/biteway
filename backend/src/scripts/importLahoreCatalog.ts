import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { connectDatabase, disconnectDatabase } from "../config/database";
import { Restaurant } from "../models/Restaurant";
import { MenuItem } from "../models/MenuItem";
import { User } from "../models/User";

dotenv.config();

interface RestaurantRecord {
  importKey: string;
  name: string;
  slug: string;
  address?: string;
  area?: string;
  cuisineCategory?: string;
  description?: string;
  sourceUrl?: string;
  sourceUrls?: string[];
  menuSourceUrl?: string;
  phone?: string;
  latitude?: number;
  longitude?: number;
  ownerEmail?: string;
  verified?: boolean;
  verificationNotes?: string;
}

interface CatalogFile {
  restaurants: RestaurantRecord[];
}

function isLocalDatabase(): boolean {
  const host = mongoose.connection.host.toLowerCase();
  return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);
}

function slugify(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function cleanUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function parseFixedReport(): RestaurantRecord[] {
    const reportPath = path.resolve(process.cwd(), "..", "docs", "LAHORE_RESTAURANT_RESEARCH_REPORT.md");
    const report = fs.readFileSync(reportPath, "utf8");
    const records: RestaurantRecord[] = [];
    for (const line of report.split(/\r?\n/)) {
      const match = line.match(/^\|\s*(\d+)\s*\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]+)\|/);
      if (!match) continue;
      const reportNumber = Number(match[1]);
      if (reportNumber === 12) continue;
      if (reportNumber < 1 || reportNumber > 42) continue;
      const name = match[2].trim();
      const area = match[3].trim();
      const address = match[4].trim();
      const cuisineCategory = match[7].trim();
      const sourceCell = match[6];
      const sourceMatch = sourceCell.match(/https?:\/\/[^)\s]+/);
      const sourceUrl = sourceMatch ? sourceMatch[0].replace(/&amp;/g, "&") : undefined;
      if (!name || !area || !address) continue;
      records.push({
        importKey: `lahore-fixed-${String(reportNumber).padStart(2, "0")}`,
        name,
        slug: `${slugify(name)}-lahore`,
        area,
        address,
        cuisineCategory,
        sourceUrl,
        sourceUrls: sourceUrl ? [sourceUrl] : [],
        verified: reportNumber === 11 || reportNumber >= 13,
        verificationNotes: "Existing evidence report; branch identity and address evidence only. Direct restaurant authorization and owner account remain missing."
      });
    }
    const unique = records.filter((record, index, all) =>
      all.findIndex((candidate) => candidate.importKey === record.importKey) === index
    );
    if (unique.length !== 41) {
      throw new Error(`Fixed report produced ${unique.length} active candidates; exactly 41 are required.`);
    }
    return unique;
  }

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const catalog: CatalogFile = { restaurants: parseFixedReport() };

  const keys = new Set<string>();
  const names = new Set<string>();
  const validationErrors: string[] = [];
  for (const record of catalog.restaurants) {
    if (!record.importKey || !record.name || !record.slug) validationErrors.push("A restaurant is missing importKey, name, or slug.");
    if (keys.has(record.importKey)) validationErrors.push(`Duplicate importKey: ${record.importKey}`);
    if (names.has(record.name.trim().toLowerCase())) validationErrors.push(`Duplicate restaurant name: ${record.name}`);
    keys.add(record.importKey);
    names.add(record.name.trim().toLowerCase());
  }
  if (validationErrors.length) throw new Error(validationErrors.join("\n"));

  if (dryRun) {
    const ready = catalog.restaurants.filter((record) =>
      record.address && record.area && record.sourceUrl
    ).length;
    const reportPath = path.resolve(process.cwd(), "..", "docs", "LAHORE_RESTAURANTS_APPROVAL_REPORT.md");
    const logPath = path.resolve(process.cwd(), "..", "docs", "RESTAURANT_IMPORT_LOG.md");
    const rows = catalog.restaurants.map((record) => [
      record.name,
      record.area ?? "Missing",
      record.sourceUrl ?? "Missing",
      "CANDIDATE - Google Maps source only",
      "Pending exact field verification",
      "PENDING",
      "Exact address, coordinates, official/menu source, and participating owner account required",
      "Not imported"
    ].map((value) => String(value).replace(/\|/g, "\\|")).join("|"));
    const report = [
      "# Lahore Restaurants Approval Report",
      "",
      `Verification date: ${new Date().toISOString().slice(0, 10)}`,
      "",
      "No candidate has been approved or imported. Administrative candidate review is not restaurant authorization.",
      "",
      "## Summary",
      "",
      `- Researched candidates: ${catalog.restaurants.length}`,
      `- Import-ready: ${ready}`,
      `- Pending: ${catalog.restaurants.length - ready}`,
      `- Approved: 0`,
      `- Imported: 0`,
      "",
      "| Restaurant name | Area | Source URL | Verification status | Configuration status | Approval status | Missing details | Import result |",
      "|---|---|---|---|---|---|---|---|",
      ...rows.map((row) => `|${row}|`)
    ].join("\n") + "\n";
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, report, "utf8");
    fs.writeFileSync(logPath, [
      "# Restaurant Import Log",
      "",
      `Run date: ${new Date().toISOString()}`,
      "Mode: dry-run",
      "",
      `- Validation passed: ${validationErrors.length === 0 ? "yes" : "no"}`,
      `- Catalog records: ${catalog.restaurants.length}`,
      `- Records imported: 0`,
      `- Records skipped: ${catalog.restaurants.length - ready}`,
      "- Database writes: none",
      "- Products inserted: 0",
      "",
      "No fake owners or production records were created."
    ].join("\n") + "\n", "utf8");
    console.log(JSON.stringify({
      mode: "dry-run",
      researched: catalog.restaurants.length,
      importReady: ready,
      pendingReview: catalog.restaurants.length - ready,
      productInsertCount: 0
    }, null, 2));
    return;
  }

  if (process.env.NODE_ENV !== "development") throw new Error("Import refused: set NODE_ENV=development.");
  await connectDatabase();
  try {
    if (!isLocalDatabase()) throw new Error("Import refused: catalog imports are restricted to a local MongoDB instance.");

    let created = 0;
    let updated = 0;
    let skipped = 0;
    for (const record of catalog.restaurants) {
      const sourceUrl = cleanUrl(record.sourceUrl);
      const sourceUrls = (record.sourceUrls ?? []).map(cleanUrl).filter((url): url is string => Boolean(url));
      const hasRequiredBusinessData = Boolean(record.address && record.area);
      if (!hasRequiredBusinessData) {
        skipped++;
        continue;
      }
      const existing = await Restaurant.findOne({
        $or: [{ importKey: record.importKey }, { slug: record.slug || slugify(record.name) }, { name: record.name }]
      });
      const data = {
        name: record.name,
        slug: record.slug || slugify(record.name),
        description: `Suggested description: ${record.cuisineCategory ?? "Restaurant"} dining in Lahore.`,
        address: record.address,
        area: record.area,
        sourceUrl,
        sourceUrls,
        menuSourceUrl: cleanUrl(record.menuSourceUrl),
        contactPhone: record.phone,
        cuisineCategory: record.cuisineCategory,
        commissionRate: 5,
        isAvailable: false,
        deliveryCoverageKm: 10,
        defaultPrepMinutes: 25,
        deliveryArea: record.area,
        suggestedSettings: {
          description: `Suggested description: ${record.cuisineCategory ?? "Restaurant"} dining in Lahore.`,
          deliveryCoverageKm: 10,
          defaultPrepMinutes: 25,
          minimumOrderCents: 0,
          deliveryFeeCents: 0,
          menuCategories: record.cuisineCategory ? [record.cuisineCategory] : [],
          isEstimated: true
        },
        verificationStatus: record.verified ? "VERIFIED" as const : "PENDING" as const,
        verificationDate: record.verified ? new Date() : undefined,
        verificationNotes: record.verificationNotes,
        approvalStatus: "PENDING" as const,
        status: "PENDING" as const,
        importKey: record.importKey
      };

      if (existing) {
        await Restaurant.updateOne({ _id: existing._id }, { $set: data });
        updated++;
      } else {
        await Restaurant.create(data);
        created++;
      }
    }

    const menuCount = await MenuItem.countDocuments();
    console.log(JSON.stringify({ mode: "import", created, updated, skipped, existingMenuItemCount: menuCount, productsInserted: 0 }, null, 2));
  } finally {
    await disconnectDatabase();
  }
}

main().catch((error: unknown) => {
  console.error("Lahore catalog import failed:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});
