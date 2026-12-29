import { RefreshError, invariant } from "../lib/errors.mjs";

const OFFICIAL_RESOURCE_HOSTS = Object.freeze(["www.e-stat.go.jp"]);

const DEFAULT_ENDPOINT = "https://api.e-stat.go.jp/rest/3.0/app/json/getStatsData";
const DEFAULT_META_ENDPOINT = "https://api.e-stat.go.jp/rest/3.0/app/json/getMetaInfo";
const DEFAULT_LIST_ENDPOINT = "https://api.e-stat.go.jp/rest/3.0/app/json/getStatsList";
const DEFAULT_CATALOG_ENDPOINT = "https://api.e-stat.go.jp/rest/3.0/app/json/getDataCatalog";
const EMPTY_CATALOG_CANDIDATE_COUNTS = Object.freeze({
  catalogRows: 0,
  datasetRows: 0,
  resourceRows: 0,
  expectedIdMatches: 0,
  allowedFormatMatches: 0,
  httpsOfficialHostMatches: 0,
  datasetTitleMarkerMatches: 0,
  resourceTitleMarkerMatches: 0,
  parseableDateMatches: 0,
  fullMatches: 0,
  latestTieCount: 0,
});

function catalogCandidateError(message, candidateDiagnostics = EMPTY_CATALOG_CANDIDATE_COUNTS) {
  const error = new RefreshError("candidate-resolution-pending", message);
  error.apiPhase = "catalog";
  error.candidateDiagnostics = candidateDiagnostics;
  return error;
}

function safeStatus(response) {
  return `HTTP ${response.status}`;
}

function apiBusinessError(phase, result, operation) {
  const error = new RefreshError(
    "api-business-error",
    `e-Stat ${operation} API reported a business error.`,
  );
  error.apiPhase = phase;
  const statusValue = result?.STATUS;
  const status =
    typeof statusValue === "number"
      ? statusValue
      : typeof statusValue === "string" && /^-?\d{1,12}$/.test(statusValue)
        ? Number(statusValue)
        : undefined;
  if (Number.isSafeInteger(status) && status !== 0) error.apiStatus = status;
  return error;
}

function apiSchemaError(phase, message, schemaFailureCode) {
  const error = new RefreshError("api-invalid-schema", message);
  error.apiPhase = phase;
  if (schemaFailureCode) error.apiSchemaFailureCode = schemaFailureCode;
  return error;
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  return value && typeof value === "object" ? [value] : [];
}

function recordsFrom(payload) {
  return asArray(payload?.GET_STATS_DATA?.STATISTICAL_DATA?.DATA_INF?.VALUE);
}

function listRecordsFrom(payload) {
  const value = payload?.GET_STATS_LIST?.DATALIST_INF?.TABLE_INF;
  return asArray(value);
}

function catalogEntriesFrom(payload) {
  return asArray(payload?.GET_DATA_CATALOG?.DATA_CATALOG_LIST_INF?.DATA_CATALOG_INF);
}

function normalizeCatalogEntries(entries) {
  return entries.map((entry) => {
    const dataset = entry?.DATASET;
    const resources = asArray(entry?.RESOURCES?.RESOURCE);
    if (
      !dataset ||
      typeof dataset !== "object" ||
      Array.isArray(dataset) ||
      resources.length === 0 ||
      resources.some(
        (resource) => !resource || typeof resource !== "object" || Array.isArray(resource),
      )
    ) {
      throw apiSchemaError("catalog", "e-Stat data-catalog entry has an unexpected schema.");
    }
    return { ...dataset, RESOURCE: resources };
  });
}

/** Resolve an official file resource by semantic identity, keeping catalog and legacy IDs distinct. */
export function resolveCatalogResource(
  datasets,
  {
    statInfId,
    requiredStatInfId,
    expectedFormat,
    titleIncludes = [],
    datasetIncludes = [],
    resourceIncludes = [],
    tableIncludes = [],
    categoryIncludes = [],
    subCategory1Includes = [],
    periodIncludes = [],
    yearIncludes = [],
  } = {},
) {
  const candidateDiagnostics = { ...EMPTY_CATALOG_CANDIDATE_COUNTS };
  candidateDiagnostics.catalogRows = Array.isArray(datasets) ? datasets.length : 0;
  if (
    !Array.isArray(datasets) ||
    (statInfId !== undefined && !/^\d{8,16}$/.test(statInfId)) ||
    (requiredStatInfId !== undefined && !/^\d{8,16}$/.test(requiredStatInfId)) ||
    (requiredStatInfId !== undefined &&
      statInfId !== undefined &&
      requiredStatInfId !== statInfId) ||
    !["CSV", "XLS", "XLSX"].includes(String(expectedFormat).toUpperCase()) ||
    ![
      titleIncludes,
      datasetIncludes,
      resourceIncludes,
      tableIncludes,
      categoryIncludes,
      subCategory1Includes,
      periodIncludes,
      yearIncludes,
    ].every(Array.isArray)
  ) {
    throw catalogCandidateError(
      "Data-catalog identity contract is incomplete.",
      candidateDiagnostics,
    );
  }
  if (subCategory1Includes.length) candidateDiagnostics.subCategory1MarkerMatches = 0;
  const semantic = [];
  for (const dataset of datasets) {
    if (!dataset || typeof dataset !== "object" || Array.isArray(dataset)) continue;
    candidateDiagnostics.datasetRows += 1;
    const datasetTitle = catalogTitle(dataset?.TITLE);
    const releaseDate = catalogText(dataset?.RELEASE_DATE);
    const lastModifiedDate = catalogText(dataset?.LAST_MODIFIED_DATE);
    const resources = asArray(dataset?.RESOURCE);
    const datasetMarkerMatch =
      Boolean(datasetTitle) && datasetIncludes.every((marker) => datasetTitle.includes(marker));
    for (const resource of resources) {
      candidateDiagnostics.resourceRows += 1;
      if (!resource || typeof resource !== "object" || Array.isArray(resource)) continue;
      const title = catalogTitle(resource?.TITLE);
      const tableTitle = catalogTitle(
        resource?.TITLE?.TABLE_NAME ?? resource?.TABLE_NAME ?? resource?.TITLE,
      );
      const subCategory1Title = catalogTitle(
        resource?.TITLE?.TABLE_SUB_CATEGORY1 ?? resource?.TABLE_SUB_CATEGORY1,
      );
      const url = catalogText(resource?.URL);
      const format = catalogText(resource?.FORMAT).toUpperCase();
      const normalizedFormat =
        format === "XLS" && String(expectedFormat).toUpperCase() === "XLSX" ? "XLSX" : format;
      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        parsed = undefined;
      }
      const combinedTitle = `${datasetTitle} ${title} ${tableTitle}`;
      const legacyStatInfId = parsed?.searchParams.get("statInfId") ?? null;
      const expectedStatInfId = requiredStatInfId ?? statInfId;
      if (legacyStatInfId === expectedStatInfId && expectedStatInfId !== undefined)
        candidateDiagnostics.expectedIdMatches += 1;
      const formatMatch = normalizedFormat === String(expectedFormat).toUpperCase();
      if (formatMatch) candidateDiagnostics.allowedFormatMatches += 1;
      const officialHostMatch =
        parsed?.protocol === "https:" && OFFICIAL_RESOURCE_HOSTS.includes(parsed.hostname);
      if (officialHostMatch) candidateDiagnostics.httpsOfficialHostMatches += 1;
      const resourceMarkerMatch =
        Boolean(title) && resourceIncludes.every((marker) => title.includes(marker));
      const tableMarkerMatch =
        Boolean(tableTitle) && tableIncludes.every((marker) => tableTitle.includes(marker));
      const subCategory1MarkerMatch =
        !subCategory1Includes.length ||
        (Boolean(subCategory1Title) &&
          subCategory1Includes.every(
            (marker) =>
              normalizedCatalogValue(subCategory1Title) === normalizedCatalogValue(marker),
          ));
      if (subCategory1Includes.length && subCategory1MarkerMatch)
        candidateDiagnostics.subCategory1MarkerMatches += 1;
      if (datasetMarkerMatch) candidateDiagnostics.datasetTitleMarkerMatches += 1;
      if (resourceMarkerMatch) candidateDiagnostics.resourceTitleMarkerMatches += 1;
      const parseableDates =
        Number.isFinite(dateValue(releaseDate)) && Number.isFinite(dateValue(lastModifiedDate));
      if (parseableDates) candidateDiagnostics.parseableDateMatches += 1;
      const resourceId = catalogText(resource?.["@id"] ?? resource?.ID);
      const fullTitleMarkers = [
        ...titleIncludes,
        ...categoryIncludes,
        ...periodIncludes,
        ...yearIncludes,
      ];
      if (
        (legacyStatInfId !== null && !/^\d{8,16}$/.test(legacyStatInfId)) ||
        !resourceId ||
        !/^[A-Za-z0-9._-]{1,128}$/.test(resourceId) ||
        !formatMatch ||
        !datasetTitle ||
        !title ||
        !releaseDate ||
        !lastModifiedDate ||
        !fullTitleMarkers.every((marker) => combinedTitle.includes(marker)) ||
        !datasetMarkerMatch ||
        !resourceMarkerMatch ||
        !tableMarkerMatch ||
        !subCategory1MarkerMatch
      )
        continue;
      if (!officialHostMatch) continue;
      if (requiredStatInfId !== undefined && legacyStatInfId !== requiredStatInfId) continue;
      candidateDiagnostics.fullMatches += 1;
      semantic.push({
        datasetTitle,
        resourceTitle: title,
        tableTitle,
        url: parsed.toString(),
        format: normalizedFormat,
        catalogFormat: format,
        releaseDate,
        lastModifiedDate,
        catalogResourceId: resourceId || undefined,
        legacyStatInfId: legacyStatInfId || undefined,
      });
    }
  }
  if (!semantic.length)
    throw catalogCandidateError(
      "No DataCatalog resource matches the complete semantic file identity and format.",
      candidateDiagnostics,
    );
  const latestDate = (candidate) =>
    Math.max(dateValue(candidate.releaseDate), dateValue(candidate.lastModifiedDate));
  if (semantic.some((candidate) => !Number.isFinite(latestDate(candidate))))
    throw catalogCandidateError(
      "DataCatalog candidate dates are not comparable.",
      candidateDiagnostics,
    );
  semantic.sort((a, b) => latestDate(b) - latestDate(a));
  const newest = semantic.filter((candidate) => latestDate(candidate) === latestDate(semantic[0]));
  candidateDiagnostics.latestTieCount = newest.length;
  if (newest.length !== 1)
    throw catalogCandidateError(
      "Multiple equally recent DataCatalog resources match the required file identity.",
      candidateDiagnostics,
    );
  const selected = newest[0];
  return { ...selected, candidateCount: semantic.length };
}

function catalogText(value) {
  const text = String(value?.$ ?? value ?? "").trim();
  const hasControl = [...text].some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint <= 0x1f || codePoint === 0x7f;
  });
  return text.length <= 500 && !hasControl ? text : "";
}

function normalizedCatalogValue(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/\s+/gu, "")
    .trim();
}

function catalogTitle(value) {
  const titleValue =
    value && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, "NAME")
      ? value.NAME
      : value;
  const text = catalogText(titleValue);
  return text && !/(?:https?:\/\/|appId\s*=|api.?key|token\s*=)/i.test(text) ? text : "";
}

function dateValue(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

/** Enumerates bounded DataCatalog dataset candidates without interpreting their resources. */
export async function fetchDataCatalog({
  appId,
  fetchImpl = fetch,
  endpoint = DEFAULT_CATALOG_ENDPOINT,
  limit = 100,
  timeoutMs = 30_000,
  maxRetries = 3,
  maxPages = 100,
  retryBaseMs = 250,
  query = {},
} = {}) {
  invariant(
    typeof appId === "string" && appId.trim(),
    "missing-api-key",
    "ESTAT_APP_ID is required for e-Stat API transport.",
  );
  invariant(
    Number.isInteger(limit) && limit > 0 && Number.isInteger(maxPages) && maxPages > 0,
    "invalid-transport-config",
    "Data-catalog pagination limits must be positive integers.",
  );
  const datasets = [];
  const seen = new Set();
  let startPosition = 1;
  let expectedTotal;
  let pageCount = 0;
  while (pageCount < maxPages) {
    pageCount += 1;
    const url = new URL(endpoint);
    url.searchParams.set("appId", appId);
    url.searchParams.set("startPosition", String(startPosition));
    url.searchParams.set("limit", String(limit));
    for (const [key, value] of Object.entries(query)) {
      if (!["statsCode", "searchWord", "dataType"].includes(key))
        throw new RefreshError(
          "invalid-data-catalog-query",
          "e-Stat data-catalog discovery contains an unsupported query field.",
        );
      if (value !== undefined && value !== null && String(value).trim())
        url.searchParams.set(key, String(value));
    }
    const { response, payload } = await requestWithRetry({
      fetchImpl,
      url,
      timeoutMs,
      maxRetries,
      retryBaseMs,
    });
    if (!response.ok)
      throw new RefreshError(
        "api-http-error",
        `e-Stat data-catalog request failed (${safeStatus(response)}).`,
      );
    if (!payload || typeof payload !== "object" || Array.isArray(payload))
      throw apiSchemaError(
        "catalog",
        "e-Stat data-catalog response has an unexpected schema.",
        "payload-not-object",
      );
    const root = payload.GET_DATA_CATALOG;
    const result = root?.RESULT;
    if (!result || String(result.STATUS) !== "0")
      throw apiBusinessError("catalog", result, "data-catalog");
    const catalogList = root?.DATA_CATALOG_LIST_INF;
    const resultInf = catalogList?.RESULT_INF;
    if (
      !catalogList ||
      typeof catalogList !== "object" ||
      Array.isArray(catalogList) ||
      !resultInf ||
      typeof resultInf !== "object" ||
      Array.isArray(resultInf)
    )
      throw apiSchemaError(
        "catalog",
        "e-Stat data-catalog response is missing paging metadata.",
        "paging-metadata-missing",
      );
    const rawTotal = catalogList.NUMBER;
    const total =
      typeof rawTotal === "number" || (typeof rawTotal === "string" && /^\d+$/.test(rawTotal))
        ? Number(rawTotal)
        : Number.NaN;
    if (
      !Number.isSafeInteger(total) ||
      total < 0 ||
      (expectedTotal !== undefined && total !== expectedTotal)
    )
      throw apiSchemaError(
        "catalog",
        "e-Stat data-catalog total is invalid or changed between pages.",
        "total-invalid",
      );
    expectedTotal = total;
    const rawCatalogPage = catalogList.DATA_CATALOG_INF;
    if (
      rawCatalogPage !== undefined &&
      rawCatalogPage !== null &&
      typeof rawCatalogPage !== "object"
    )
      throw apiSchemaError("catalog", "e-Stat data-catalog entries have an unexpected schema.");
    const catalogPage = catalogEntriesFrom(payload);
    if (catalogPage.length > limit)
      throw new RefreshError(
        "api-limit-exceeded",
        "e-Stat data-catalog returned more datasets than requested.",
      );
    const page = normalizeCatalogEntries(catalogPage);
    const from = Number(resultInf.FROM_NUMBER);
    const to = Number(resultInf.TO_NUMBER);
    if (
      catalogPage.length &&
      (!Number.isSafeInteger(from) ||
        !Number.isSafeInteger(to) ||
        from !== startPosition ||
        to !== startPosition + catalogPage.length - 1)
    )
      throw new RefreshError(
        "api-page-range-mismatch",
        "e-Stat data-catalog page range does not match the request.",
      );
    datasets.push(...page);
    const next = String(resultInf.NEXT_KEY ?? "").trim();
    if (next) {
      if (seen.has(next))
        throw new RefreshError("api-paging-loop", "e-Stat data-catalog repeated a paging token.");
      seen.add(next);
      const nextPosition = Number(next);
      if (
        !Number.isSafeInteger(nextPosition) ||
        nextPosition !== startPosition + catalogPage.length ||
        catalogPage.length === 0
      )
        throw new RefreshError(
          "api-invalid-next-key",
          "e-Stat data-catalog returned an invalid continuation key.",
        );
      startPosition = nextPosition;
      continue;
    }
    if (datasets.length !== expectedTotal)
      throw new RefreshError(
        "api-incomplete-result",
        "e-Stat data-catalog dataset count does not match its declared total.",
      );
    return { datasets, datasetCount: datasets.length, pageCount, declaredTotal: expectedTotal };
  }
  throw new RefreshError(
    "api-page-limit",
    "e-Stat data-catalog discovery exceeded the configured maximum page count.",
  );
}

/** Fetch the complete bounded set of table candidates returned by getStatsList. */
export async function fetchStatsList({
  appId,
  fetchImpl = fetch,
  endpoint = DEFAULT_LIST_ENDPOINT,
  limit = 100,
  timeoutMs = 30_000,
  maxRetries = 3,
  maxPages = 100,
  retryBaseMs = 250,
  query = {},
} = {}) {
  invariant(
    typeof appId === "string" && appId.trim(),
    "missing-api-key",
    "ESTAT_APP_ID is required for e-Stat API transport.",
  );
  invariant(
    Number.isInteger(limit) && limit > 0 && Number.isInteger(maxPages) && maxPages > 0,
    "invalid-transport-config",
    "Stats-list pagination limits must be positive integers.",
  );
  const candidates = [];
  const seen = new Set();
  let startPosition = 1;
  let expectedTotal;
  let pageCount = 0;
  while (pageCount < maxPages) {
    pageCount += 1;
    const url = new URL(endpoint);
    url.searchParams.set("appId", appId);
    url.searchParams.set("startPosition", String(startPosition));
    url.searchParams.set("limit", String(limit));
    for (const [key, value] of Object.entries(query)) {
      if (
        ![
          "statsCode",
          "searchWord",
          "statsField",
          "surveyYears",
          "openYears",
          "updatedDate",
        ].includes(key)
      ) {
        throw new RefreshError(
          "invalid-stats-list-query",
          "e-Stat table discovery contains an unsupported query field.",
        );
      }
      if (value !== undefined && value !== null && String(value).trim())
        url.searchParams.set(key, String(value));
    }
    const { response, payload } = await requestWithRetry({
      fetchImpl,
      url,
      timeoutMs,
      maxRetries,
      retryBaseMs,
    });
    if (!response.ok)
      throw new RefreshError(
        "api-http-error",
        `e-Stat table-list request failed (${safeStatus(response)}).`,
      );
    if (!payload || typeof payload !== "object" || Array.isArray(payload))
      throw apiSchemaError(
        "table-list",
        "e-Stat table-list response has an unexpected schema.",
        "payload-not-object",
      );
    const root = payload.GET_STATS_LIST;
    const result = root?.RESULT;
    if (!result || String(result.STATUS) !== "0")
      throw apiBusinessError("table-list", result, "table-list");
    const list = root?.DATALIST_INF;
    const resultInf = list?.RESULT_INF;
    if (!list || typeof list !== "object" || !resultInf || typeof resultInf !== "object")
      throw apiSchemaError(
        "table-list",
        "e-Stat table-list response is missing paging metadata.",
        "paging-metadata-missing",
      );
    const total = Number(list.NUMBER);
    if (
      !Number.isSafeInteger(total) ||
      total < 0 ||
      (expectedTotal !== undefined && total !== expectedTotal)
    )
      throw apiSchemaError(
        "table-list",
        "e-Stat table-list total is invalid or changed between pages.",
        "total-invalid",
      );
    expectedTotal = total;
    const page = listRecordsFrom(payload);
    if (page.length > limit)
      throw new RefreshError(
        "api-limit-exceeded",
        "e-Stat table-list returned more candidates than requested.",
      );
    const from = Number(resultInf.FROM_NUMBER);
    const to = Number(resultInf.TO_NUMBER);
    if (
      page.length &&
      (!Number.isSafeInteger(from) ||
        !Number.isSafeInteger(to) ||
        from !== startPosition ||
        to !== startPosition + page.length - 1)
    )
      throw new RefreshError(
        "api-page-range-mismatch",
        "e-Stat table-list page range does not match the request.",
      );
    candidates.push(...page);
    const next = String(resultInf.NEXT_KEY ?? "").trim();
    if (next) {
      if (seen.has(next))
        throw new RefreshError("api-paging-loop", "e-Stat table-list repeated a paging token.");
      seen.add(next);
      const nextPosition = Number(next);
      if (
        !Number.isSafeInteger(nextPosition) ||
        nextPosition !== startPosition + page.length ||
        page.length === 0
      )
        throw new RefreshError(
          "api-invalid-next-key",
          "e-Stat table-list returned an invalid continuation key.",
        );
      startPosition = nextPosition;
      continue;
    }
    if (candidates.length !== expectedTotal)
      throw new RefreshError(
        "api-incomplete-result",
        "e-Stat table-list candidate count does not match its declared total.",
      );
    return {
      candidates,
      candidateCount: candidates.length,
      pageCount,
      declaredTotal: expectedTotal,
    };
  }
  throw new RefreshError(
    "api-page-limit",
    "e-Stat table discovery exceeded the configured maximum page count.",
  );
}

export async function fetchStatsData({
  statsDataId,
  appId,
  fetchImpl = fetch,
  endpoint = DEFAULT_ENDPOINT,
  limit = 100_000,
  timeoutMs = 30_000,
  maxRetries = 3,
  maxPages = 10_000,
  retryBaseMs = 250,
  onPage = () => {},
  filters = {},
} = {}) {
  invariant(
    typeof statsDataId === "string" && /^\d{8,16}$/.test(statsDataId),
    "invalid-identity",
    "A valid API statsDataId is required.",
  );
  invariant(
    typeof appId === "string" && appId.trim(),
    "missing-api-key",
    "ESTAT_APP_ID is required for e-Stat API transport.",
  );
  invariant(
    Number.isInteger(limit) && limit > 0,
    "invalid-transport-config",
    "API limit must be a positive integer.",
  );
  const allRecords = [];
  const seenTokens = new Set();
  let startPosition = 1;
  let pageNumber = 0;
  let expectedTotal;

  while (pageNumber < maxPages) {
    pageNumber += 1;
    const url = new URL(endpoint);
    url.searchParams.set("appId", appId);
    url.searchParams.set("statsDataId", statsDataId);
    url.searchParams.set("limit", String(limit));
    url.searchParams.set("startPosition", String(startPosition));
    url.searchParams.set("metaGetFlg", "Y");
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== null && String(value) !== "")
        url.searchParams.set(key, String(value));
    }

    const { response, payload } = await requestWithRetry({
      fetchImpl,
      url,
      timeoutMs,
      maxRetries,
      retryBaseMs,
    });
    if (!response.ok)
      throw new RefreshError(
        "api-http-error",
        `e-Stat API request failed (${safeStatus(response)}).`,
      );
    const contentType = response.headers?.get?.("content-type") || "";
    if (contentType && !/json/i.test(contentType))
      throw new RefreshError("api-invalid-content", "e-Stat API returned a non-JSON response.");
    if (!payload || typeof payload !== "object" || Array.isArray(payload))
      throw apiSchemaError("stats-data", "e-Stat API response has an unexpected schema.");
    const result = payload?.GET_STATS_DATA?.RESULT;
    if (!result || String(result.STATUS) !== "0")
      throw apiBusinessError("stats-data", result, "statistics data");
    const statisticalData = payload?.GET_STATS_DATA?.STATISTICAL_DATA;
    const dataInf = statisticalData?.DATA_INF;
    const resultInf = statisticalData?.RESULT_INF;
    if (!dataInf || typeof dataInf !== "object" || !resultInf || typeof resultInf !== "object")
      throw apiSchemaError(
        "stats-data",
        "e-Stat API response is missing statistical data or paging metadata.",
      );
    const records = recordsFrom(payload);
    const total = Number(resultInf.TOTAL_NUMBER);
    if (!Number.isSafeInteger(total) || total < 0)
      throw apiSchemaError("stats-data", "e-Stat API returned an invalid filtered total count.");
    if (expectedTotal !== undefined && total !== expectedTotal)
      throw new RefreshError(
        "api-inconsistent-total",
        "e-Stat filtered total count changed between pages.",
      );
    expectedTotal = total;
    if (records.length > limit)
      throw new RefreshError(
        "api-limit-exceeded",
        "e-Stat API returned more records than the requested page limit.",
      );
    const from = Number(resultInf.FROM_NUMBER);
    const to = Number(resultInf.TO_NUMBER);
    if (
      records.length > 0 &&
      (!Number.isSafeInteger(from) ||
        !Number.isSafeInteger(to) ||
        from !== startPosition ||
        to !== startPosition + records.length - 1)
    ) {
      throw new RefreshError(
        "api-page-range-mismatch",
        "e-Stat page range metadata does not match the requested page.",
      );
    }
    allRecords.push(...records);
    onPage({
      endpointId: "estat:getStatsData",
      page: pageNumber,
      records: records.length,
      cumulativeRecords: allRecords.length,
    });

    const nextKey = resultInf.NEXT_KEY;
    if (nextKey && String(nextKey).trim()) {
      const token = String(nextKey).trim();
      if (seenTokens.has(token))
        throw new RefreshError("api-paging-loop", "e-Stat API repeated a paging token.");
      seenTokens.add(token);
      const nextPosition = Number(token);
      if (!Number.isSafeInteger(nextPosition) || nextPosition <= startPosition)
        throw new RefreshError(
          "api-invalid-next-key",
          "e-Stat API returned an invalid paging continuation key.",
        );
      startPosition = nextPosition;
      if (records.length === 0)
        throw new RefreshError(
          "api-incomplete-page",
          "e-Stat API paging advanced without returning records.",
        );
      continue;
    }
    if (allRecords.length !== expectedTotal) {
      throw new RefreshError(
        "api-incomplete-result",
        "e-Stat API result count does not match its declared total.",
      );
    }
    return {
      records: allRecords,
      recordCount: allRecords.length,
      pageCount: pageNumber,
      declaredTotal: expectedTotal,
    };
  }
  throw new RefreshError(
    "api-page-limit",
    "e-Stat API exceeded the configured maximum page count.",
  );
}

export async function fetchMetaInfo({
  statsDataId,
  appId,
  fetchImpl = fetch,
  endpoint = DEFAULT_META_ENDPOINT,
  timeoutMs = 30_000,
  maxRetries = 3,
  retryBaseMs = 250,
} = {}) {
  invariant(
    typeof statsDataId === "string" && /^\d{8,16}$/.test(statsDataId),
    "invalid-identity",
    "A valid API statsDataId is required.",
  );
  invariant(
    typeof appId === "string" && appId.trim(),
    "missing-api-key",
    "ESTAT_APP_ID is required for e-Stat API transport.",
  );
  const url = new URL(endpoint);
  url.searchParams.set("appId", appId);
  url.searchParams.set("statsDataId", statsDataId);
  const { response, payload } = await requestWithRetry({
    fetchImpl,
    url,
    timeoutMs,
    maxRetries,
    retryBaseMs,
  });
  if (!response.ok)
    throw new RefreshError(
      "api-http-error",
      `e-Stat metadata request failed (${safeStatus(response)}).`,
    );
  const result = payload?.GET_META_INFO?.RESULT;
  const metadata = payload?.GET_META_INFO?.METADATA_INF;
  if (!result || String(result.STATUS) !== "0")
    throw apiBusinessError("metadata", result, "metadata");
  if (!metadata || typeof metadata !== "object")
    throw apiSchemaError("metadata", "e-Stat metadata response has an unexpected schema.");
  return payload;
}

async function requestWithRetry({ fetchImpl, url, timeoutMs, maxRetries, retryBaseMs }) {
  for (let attempt = 0; ; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(url, { signal: controller.signal });
    } catch (error) {
      clearTimeout(timer);
      if (error instanceof RefreshError) throw error;
      if (error?.name === "AbortError") {
        if (attempt >= maxRetries)
          throw new RefreshError("api-timeout", "e-Stat API request timed out.");
        await delay(retryBaseMs * 2 ** attempt);
        continue;
      }
      if (attempt >= maxRetries)
        throw new RefreshError(
          "api-network-error",
          "e-Stat API request failed after the retry limit.",
        );
      await delay(retryBaseMs * 2 ** attempt);
      continue;
    }
    if ((response.status === 429 || response.status >= 500) && attempt < maxRetries) {
      clearTimeout(timer);
      await delay(retryBaseMs * 2 ** attempt);
      continue;
    }
    if (!response.ok) {
      clearTimeout(timer);
      return { response };
    }
    const contentType = response.headers?.get?.("content-type") || "";
    if (contentType && !/json/i.test(contentType)) {
      clearTimeout(timer);
      throw new RefreshError("api-invalid-content", "e-Stat API returned a non-JSON response.");
    }
    try {
      const payload = await response.json();
      clearTimeout(timer);
      return { response, payload };
    } catch (error) {
      clearTimeout(timer);
      if (error?.name === "AbortError") {
        if (attempt >= maxRetries)
          throw new RefreshError("api-timeout", "e-Stat API request timed out.");
        await delay(retryBaseMs * 2 ** attempt);
        continue;
      }
      throw new RefreshError("api-invalid-json", "e-Stat API returned invalid JSON.");
    }
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
