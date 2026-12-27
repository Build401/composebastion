import { z } from "zod";

export const platformIdSchema = z.string().uuid();
export const platformTimestampSchema = z.string().datetime({ offset: true });
export const platformRoleSchema = z.enum(["owner", "admin", "operator", "viewer"]);
export const platformSeveritySchema = z.enum(["info", "warning", "error", "critical"]);

export type PlatformRole = z.infer<typeof platformRoleSchema>;
export type PlatformSeverity = z.infer<typeof platformSeveritySchema>;
