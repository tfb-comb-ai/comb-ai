import { officeFormatOf } from "./formats";





export function splitUpload(files: File[]): { office: File[]; rest: File[] } {
  const office: File[] = [];
  const rest: File[] = [];
  for (const file of files) (officeFormatOf(file.name) ? office : rest).push(file);
  return { office, rest };
}
