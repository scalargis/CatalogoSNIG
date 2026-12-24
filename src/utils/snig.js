const SNIG_HOST = /^https?:\/\/snig\.dgterritorio\.gov\.pt(\/|$)/i;

const REGION_PREFIX = 'region:';

const LETTERS = { a: 'aáàâãä', e: 'eéèêë', i: 'iíìîï', o: 'oóòôõö', u: 'uúùûü', c: 'cç', n: 'nñ' };

const NOT_IN_WORD = '[^a-zA-Z0-9À-ÖØ-öø-ÿ]';

const KEYWORD_FIELDS = ['theme', '', 'place', 'taxon', 'discipline', 'temporal', 'stratum', 'instrument', 'parameter',
  'platform', 'project', 'keyword'].map(name => `th_otherKeywords-${name}.default`);

const TEXT_FIELDS = ['resourceTitleObject.default', 'resourceAltTitleObject.default', 'th_otherKeywords-*.default'];

const ACCENTED = 'áàâãäéèêëíìîïóòôõöúùûüçñ';
const PLAIN = 'aaaaaeeeeiiiiooooouuuucn';

const DATE_FIELDS = ['revisionDateForResource', 'creationDateForResource', 'publicationDateForResource'];

/** True when the URL is the SNIG catalogue of DGT. */
export const isSnigUrl = (url) => SNIG_HOST.test(url);

/** The records that the SNIG search offers: no templates. */
export const snigBaseFilter = { term: { isTemplate: 'n' } };

const snigTypeFilter = { terms: { resourceType: ['dataset', 'series'] } };

/** Lower case with no accents. */
export const fold = (text) => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const toWords = (text) => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const wordPattern = (word) => [...word].map(char => {
  const variants = LETTERS[char] || char;
  return `[${variants}${variants.toUpperCase()}]`;
}).join('');

const matchWords = (patterns) => patterns.map(pattern => ({
  query_string: { query: `/${pattern}/`, fields: TEXT_FIELDS }
}));

/** Each word of the text is a whole word of a title or of a keyword with no thesaurus. */
export const snigTextQuery = (text) => ({
  bool: { filter: matchWords(toWords(text).map(w => `(.*${NOT_IN_WORD})?${wordPattern(w)}(${NOT_IN_WORD}.*)?`)) }
});

/** The suggestion request of the SNIG text filter. */
export const snigSuggestBody = (text) => {
  const prefixes = toWords(text).map(w => `(.*${NOT_IN_WORD})?${wordPattern(w)}.*`);
  return {
    size: 100,
    query: { bool: { filter: [snigBaseFilter, snigTypeFilter, ...matchWords(prefixes)] } },
    aggs: Object.fromEntries(KEYWORD_FIELDS.map((field, i) =>
      [`k${i}`, { terms: { field, size: 200, include: prefixes[0] } }])),
    _source: ['resourceTitleObject.default']
  };
};

/** Keywords and titles with a word that starts with each typed word. Those that start with the text go first. */
export const snigSuggestions = (json, text) => {
  const words = toWords(text);
  const keywords = Object.values(json?.aggregations || {}).flatMap(a => a.buckets.map(b => String(b.key)));
  const titles = (json?.hits?.hits || []).map(h => h._source?.resourceTitleObject?.default).filter(Boolean);
  const unique = new Map([...keywords, ...titles].map(value => [fold(value), value]));
  const starts = (value) => (fold(value).startsWith(fold(text)) ? 0 : 1);
  return [...unique.values()]
    .filter(value => {
      const parts = toWords(value);
      return words.every(word => parts.some(part => part.startsWith(word)));
    })
    .sort((a, b) => starts(a) - starts(b) || a.localeCompare(b, 'pt'))
    .slice(0, 100);
};

/** The regions of a geometry parameter, with no repeats. */
export const regionUris = (value) => [...new Set([].concat(value ?? [])
  .flatMap(item => String(item ?? '').split(' or '))
  .map(item => item.trim())
  .filter(item => item.startsWith(REGION_PREFIX))
  .map(item => item.substring(REGION_PREFIX.length)))];

export const regionPath = (uri) => `/srv/api/registries/vocabularies/search?${new URLSearchParams({
  type: 'CONTAINS', thesaurus: 'external.place.regions', rows: 1, uri, lang: 'por'
})}`;

export const regionsPath = (filter, rows) => `/srv/api/registries/vocabularies/search?${new URLSearchParams({
  type: 'CONTAINS', thesaurus: 'external.place.regions', rows: rows || 200, q: filter, uri: '*QUERY*', lang: 'por'
})}`;

const boxOfWkt = (wkt) => {
  const numbers = (String(wkt).match(/-?\d+(\.\d+)?/g) || []).map(Number);
  const x = numbers.filter((n, i) => i % 2 === 0);
  const y = numbers.filter((n, i) => i % 2 === 1);
  return x.length ? [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)] : null;
};

const geoFilter = (shape, [west, south, east, north], relation) => ({
  bool: {
    should: [
      { geo_shape: { geom: { shape, relation } } },
      {
        bool: {
          must_not: { exists: { field: 'geom' } },
          filter: { geo_bounding_box: { location: { top_left: [west, north], bottom_right: [east, south] } } }
        }
      }
    ],
    minimum_should_match: 1
  }
});

const boxFilter = (region, relation) => {
  const box = [region.coordWest, region.coordSouth, region.coordEast, region.coordNorth].map(Number);
  const [west, south, east, north] = box;
  return geoFilter({ type: 'envelope', coordinates: [[west, north], [east, south]] }, box, relation);
};

/** The records inside the bounding box of any of the given regions of the SNIG thesaurus. */
export const regionFilter = (regions, relation) => {
  if (!regions?.length) return { match_none: {} };
  return { bool: { should: regions.map(region => boxFilter(region, relation)), minimum_should_match: 1 } };
};

/** The records of a map extent in WKT. */
export const wktFilter = (wkt, relation) => {
  const box = boxOfWkt(wkt);
  return box ? geoFilter(wkt, box, relation) : null;
};

const scale = (range) => ({ range: { resolutionScaleDenominator: range } });

const inDates = (field, range) => ({ range: { [field]: range } });

const referenceDate = (from, to) => ({
  bool: {
    should: DATE_FIELDS.map((field, i) => ({
      bool: {
        filter: [inDates(field, from ? { gte: from } : { lt: to })],
        must_not: [
          ...DATE_FIELDS.slice(0, i).map(f => ({ exists: { field: f } })),
          ...(to ? [inDates(field, { gte: to })] : [])
        ]
      }
    })),
    minimum_should_match: 1
  }
});

const termsFacet = (label, field, values = {}, strings = {}, size = 100) => ({ label, field, values, strings, size });

const queryFacet = (label, queries) => ({ label, queries });

/** The dimensions of the SNIG summary, with the value codes of the GeoNetwork 3 search. */
export const SNIG_FACETS = {
  dataPolicy: termsFacet('Política de dados', 'dataPolicy', { 'Não definida': 'dataPolicy_undefined' }),
  hvd: termsFacet('Conjunto de dados de elevado valor', 'isHVD', { Sim: 'HVD' }),
  openServiceType: termsFacet('Serviços', 'openServiceType'),
  orgNameSNIG: termsFacet('Entidade responsável', 'OrgForResourceObject.default', {}, {}, 2000),
  geographicCoverageDesc: termsFacet('Cobertura geográfica', 'geographicCoverageDesc',
    { 'Não definida': 'geographicCoverage_undefined' }),
  cartografia: termsFacet('Cartografia', 'cartografia', { Outra: 'cartografia_undefined' }),
  dataType: termsFacet('Tipo de dados', 'dataType',
    { Outros: 'dataType_other', 'Não definido': 'dataType_undefined' },
    { grid: 'Matricial (grid)', vector: 'Vectorial' }),
  denominatorRange: queryFacet('Escala', {
    '01_100000': scale({ gte: 100000 }),
    '02_10000_100000': scale({ gt: 10000, lt: 100000 }),
    '03_10000': scale({ gt: 0, lte: 10000 }),
    denominator_undefined: { term: { denominatorRangeOrd: '04_undefined' } }
  }),
  resolutionRange: queryFacet('Resolução', {
    '01_100': { term: { resolutionRangeOrd: '01_100' } },
    '02_10_100': {
      bool: {
        filter: [{ term: { resolutionRangeOrd: '02_10_100' } }],
        must_not: [{ term: { resolutionDistance: '10 m' } }]
      }
    },
    '03_10': {
      bool: {
        should: [{ term: { resolutionRangeOrd: '03_10' } }, { term: { resolutionDistance: '10 m' } }],
        minimum_should_match: 1
      }
    },
    resolution_undefined: { term: { resolutionRangeOrd: '04_undefined' } }
  }),
  referenceDateRange: queryFacet('Data de referência', {
    '01_2015_higher': referenceDate('2015-01-01'),
    '02_2005_2015': referenceDate('2005-01-01', '2015-01-01'),
    '03_2005_lower': referenceDate(null, '2005-01-01')
  }),
  inspirecore: termsFacet('Reportados Diretiva INSPIRE', 'inspirecore', { Sim: 'INSPIRECORE' }),
  dataFormat: termsFacet('Formatos de distribuição', 'dataFormat',
    { Outros: 'dataFormat_other', 'Não definida': 'dataFormat_undefined' })
};

/** The filter of one value of a SNIG dimension, or null for another dimension. */
export const snigFacetFilter = (name, value) => {
  const facet = SNIG_FACETS[name];
  if (!facet) return null;
  if (facet.queries) return facet.queries[value] || { match_none: {} };
  const indexed = Object.keys(facet.values).find(key => facet.values[key] === value) || value;
  return { term: { [facet.field]: indexed } };
};

export const snigAggregations = () => Object.fromEntries(Object.entries(SNIG_FACETS).map(([name, facet]) =>
  [name, facet.queries
    ? { filters: { filters: facet.queries } }
    : { terms: { field: facet.field, size: facet.size } }]));

export const snigDimensions = (aggregations) => Object.entries(SNIG_FACETS).map(([name, facet]) => {
  const buckets = aggregations?.[name]?.buckets || [];
  const counts = facet.queries
    ? Object.entries(buckets).map(([value, b]) => [value, b.doc_count, value])
    : buckets.map(b => [facet.values[b.key] || String(b.key), b.doc_count, facet.strings[b.key]]);
  return {
    '@name': name,
    '@label': facet.label,
    category: counts.filter(([, count]) => count > 0).map(([value, count, label]) =>
      ({ '@value': value, '@label': label || value, '@count': String(count) }))
  };
});

const foldedSort = (field) => ({
  order: 'asc',
  type: 'keyword',
  source: `String best = null;
    for (def value : doc['${field}']) {
      String text = value.toLowerCase();
      for (int i = 0; i < ${ACCENTED.length}; i++) {
        text = text.replace('${ACCENTED}'.substring(i, i + 1), '${PLAIN}'.substring(i, i + 1));
      }
      if (best == null || text.compareTo(best) < 0) { best = text; }
    }
    if (best != null) { emit(best); }`
});

const SNIG_SORTS = {
  referenceDateOrd: {
    order: 'desc',
    type: 'date',
    source: `for (String field : new String[] {${DATE_FIELDS.map(f => `'${f}'`).join(', ')}}) {
      def values = doc[field];
      if (values.size() > 0) {
        emit(values[values.size() - 1].toInstant().toEpochMilli());
        return;
      }
    }`
  },
  orgNameSNIG: foldedSort('OrgForResourceObject.default'),
  topicCatLang: foldedSort('cl_topic.default'),
  title: { order: 'asc', field: 'resourceTitleObject.default.sort' }
};

/** The sort of a SNIG sort option: text from A to Z, dates from the newest. reverse is from low to high, as on GeoNetwork 3. */
export const snigSort = (sortBy, sortOrder) => {
  const sort = SNIG_SORTS[sortBy];
  if (!sort) return null;
  const asked = sortOrder === 'reverse' ? 'asc' : sortOrder;
  const order = ['asc', 'desc'].includes(asked) ? asked : sort.order;
  const missing = order === sort.order ? '_last' : '_first';
  const field = sort.field || 'sortKey';
  return {
    sort: [{ [field]: { order, missing } }, { uuid: 'asc' }],
    ...(sort.source
      ? { runtime_mappings: { [field]: { type: sort.type, script: { source: sort.source } } } }
      : null)
  };
};
