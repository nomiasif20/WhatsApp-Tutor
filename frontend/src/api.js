let scope = { studentId: "", parentId: "" };

export function setScope(next = {}) {
  scope = {
    studentId: next.studentId || "",
    parentId: next.parentId || "",
  };
}

const DESK_PATHS = ["/api/chat", "/api/ask", "/api/practice", "/api/progress", "/api/syllabus", "/api/lesson", "/api/exams"];

function scopedPath(path) {
  const url = new URL(path, "http://desk.local");
  const onDesk = DESK_PATHS.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`));
  if (scope.studentId && onDesk && !url.searchParams.has("student_id")) {
    url.searchParams.set("student_id", scope.studentId);
  }
  if (scope.parentId && url.pathname.startsWith("/api/family") && !url.searchParams.has("parent_id")) {
    url.searchParams.set("parent_id", scope.parentId);
  }
  return `${url.pathname}${url.search}`;
}

export async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = sessionStorage.getItem("token");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let body = options.body;
  if (options.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.json);
  }
  const response = await fetch(scopedPath(path), {
    method: options.method || "GET",
    headers,
    body,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = data.detail;
    throw new Error(typeof detail === "string" ? detail : "The request could not be completed.");
  }
  return data;
}

export function when(value) {
  if (!value) return "";
  const date = new Date(String(value).replace(" ", "T"));
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-ZA", { day: "numeric", month: "short" });
}

export function percent(value) {
  if (value === null || value === undefined) return "Not yet";
  return `${Math.round(value * 100)}%`;
}

export function gradeLabel(grade) {
  return grade ? `Grade ${grade}` : "Grades 7–9";
}
