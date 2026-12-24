import { fetchJson } from './fetch';
import {
  SNIG_FACETS, fold, isSnigUrl, regionFilter, regionPath, regionUris, regionsPath, snigAggregations, snigBaseFilter,
  snigDimensions, snigFacetFilter, snigSort, snigSuggestBody, snigSuggestions, snigTextQuery, wktFilter
} from './snig';

const SEARCH_PATH = '/srv/api/search/records/_search';

const TEXT_PARAMS = ['any', 'anylight', 'anysnig'];

const LANG = 'langpor';

const RESOURCE_TYPES = {
  dataset: 'Conjunto de dados',
  series: 'Série',
  service: 'Serviço',
  nonGeographicDataset: 'Conjunto de dados não geográficos'
};

const TOPICS = {
  farming: 'Agricultura, Pesca, Pecuária',
  biota: 'Biotopos',
  boundaries: 'Limites Administrativos',
  climatologyMeteorologyAtmosphere: 'Climatologia, Atmosfera',
  economy: 'Economia',
  elevation: 'Altimetria, Batimetria',
  environment: 'Ambiente',
  geoscientificInformation: 'Informação geocientífica',
  health: 'Saúde',
  imageryBaseMapsEarthCover: 'Mapas de base, Coberturas Aéreas, imagens de Satélite',
  intelligenceMilitary: 'Informação militar',
  inlandWaters: 'Águas interiores',
  location: 'Localização',
  oceans: 'Oceanos',
  planningCadastre: 'Planeamento e Cadastro',
  society: 'Sociedade e Cultura',
  structure: 'Património Edificado',
  transportation: 'Transporte',
  utilitiesCommunication: 'Infraestruturas e comunicação'
};

const ROLES = ['author', 'owner', 'resourceProvider', 'originator', 'pointOfContact', 'publisher', 'user'];

const FIELDS = {
  type: 'resourceType',
  topicCat: 'cl_topic.key',
  keyword: 'tag.default',
  orgName: 'OrgForResourceObject.default',
  spatialRepresentationType: 'cl_spatialRepresentationType.key',
  maintenanceAndUpdateFrequency: 'cl_maintenanceAndUpdateFrequency.key',
  status: 'cl_status.key',
  denominator: 'resolutionScaleDenominator',
  createDateYear: 'creationYearForResource',
  _cat: 'cat'
};

const FACETS = {
  type: { label: 'Tipo de recurso', field: 'resourceType', strings: RESOURCE_TYPES },
  topicCat: { label: 'Tema', field: 'cl_topic.key', strings: TOPICS },
  keyword: { label: 'Palavras-chave', field: 'tag.default' },
  orgName: { label: 'Entidade responsável', field: 'OrgForResourceObject.default' },
  serviceType: { label: 'Tipo de serviço', field: 'serviceType' },
  spatialRepresentationType: { label: 'Representação espacial', field: 'cl_spatialRepresentationType.default' },
  maintenanceAndUpdateFrequency: { label: 'Frequência de atualização', field: 'cl_maintenanceAndUpdateFrequency.default' },
  status: { label: 'Estado', field: 'cl_status.default' },
  format: { label: 'Formato', field: 'format' },
  denominator: { label: 'Escala', field: 'resolutionScaleDenominator' },
  createDateYear: { label: 'Ano de criação', field: 'creationYearForResource' }
};

const DATES = {
  date: 'changeDate',
  changeDate: 'changeDate',
  createDate: 'createDate',
  creationDate: 'creationDateForResource',
  publicationDate: 'publicationDateForResource',
  revisionDate: 'revisionDateForResource'
};

const SORTS = {
  title: { field: 'resourceTitleObject.default.sort', order: 'asc' },
  changeDate: { field: 'changeDate', order: 'desc' },
  createDate: { field: 'createDate', order: 'desc' }
};

const RELATIONS = {
  overlaps: 'intersects',
  within_bbox: 'within'
};

const SOURCE = [
  'uuid',
  'resourceTitleObject.default',
  'resourceAbstractObject.default',
  'contactForResource.organisationObject.default',
  'contactForResource.role',
  'creationDateForResource',
  'publicationDateForResource',
  'revisionDateForResource',
  'cl_topic',
  'geom',
  'link'
];

/** True when the catalogue config names GeoNetwork 4. */
export const isGeonetwork4 = (cfg) => Number(cfg?.geonetwork_version) === 4;

/** The filters and the sort options of a GeoNetwork 4 catalogue with no own config. */
export const geonetwork4Defaults = {
  filters: [
    { id: 'what', type: 'Any', label: 'O quê?', query: 'anylight' }
  ],
  sortOptions: [
    { label: 'Relevância', value: 'relevance' },
    { label: 'Data de modificação', value: 'changeDate' },
    { label: 'Título', value: 'title' }
  ]
};

const toList = (value) => (value == null ? [] : [].concat(value));

const clean = (text) => String(text ?? '').replace(/\|/g, ' ');

const textQuery = (text) => ({
  multi_match: {
    query: text,
    type: 'cross_fields',
    operator: 'and',
    fields: ['any.default', `any.${LANG}`, 'resourceTitleObject.default^5', 'tag.default^2']
  }
});

const prefixQuery = (text) => ({
  multi_match: {
    query: text,
    type: 'bool_prefix',
    operator: 'and',
    fields: ['any.default', `any.${LANG}`]
  }
});

/** One search value as a query. A value with " or " matches any of its parts. */
const anyOf = (value, build) => {
  const parts = String(value).split(' or ').map(v => v.trim()).filter(Boolean);
  return parts.length > 1 ? { bool: { should: parts.map(build), minimum_should_match: 1 } } : build(parts[0]);
};

const buildQuery = (params, snig = false, regions = []) => {
  const must = [];
  const filter = snig ? [snigBaseFilter] : [];

  Object.entries(params).forEach(([name, value]) => {
    const values = toList(value).filter(v => v !== '' && v != null);
    if (!values.length) return;

    if (TEXT_PARAMS.includes(name)) {
      const build = snig && name === 'anysnig' ? snigTextQuery : textQuery;
      values.forEach(v => { if (String(v).trim()) must.push(anyOf(v, build)); });
      return;
    }

    if (name === 'facet.q') {
      String(values[0]).split('&').forEach(item => {
        const at = item.indexOf('/');
        const key = item.substring(0, at);
        const value = decodeURIComponent(item.substring(at + 1));
        const field = FACETS[key]?.field || FIELDS[key] || key;
        filter.push((snig && snigFacetFilter(key, value)) || { term: { [field]: value } });
      });
      return;
    }

    if (name === 'relation') return;

    if (name === 'geometry') {
      const relation = RELATIONS[toList(params.relation)[0]] || 'intersects';
      if (snig && regionUris(values).length) {
        filter.push(regionFilter(regions, relation));
        return;
      }
      if (!/^\s*[a-z]+\s*\(/i.test(values[0])) return;
      const extent = snig && wktFilter(values[0], relation);
      filter.push(extent || { geo_shape: { geom: { shape: values[0], relation } } });
      return;
    }

    const range = name.match(/^(.+)(From|To)$/);
    if (range && DATES[range[1]]) {
      filter.push({ range: { [DATES[range[1]]]: { [range[2] === 'From' ? 'gte' : 'lte']: values[0] } } });
      return;
    }

    const field = FIELDS[name] || (snig && SNIG_FACETS[name]?.field) || name;
    values.forEach(v => filter.push(anyOf(v, part => ({ term: { [field]: part } }))));
  });

  return { bool: { must, filter } };
};

const buildSort = (sortBy, sortOrder) => {
  const last = [{ [SORTS.title.field]: 'asc' }, { uuid: 'asc' }];
  if (!sortBy || sortBy === 'relevance') return ['_score', ...last];
  const sort = SORTS[sortBy] || { field: sortBy, order: 'asc' };
  const order = ['asc', 'desc'].includes(sortOrder) ? sortOrder : sort.order;
  return [{ [sort.field]: { order, unmapped_type: 'keyword' } }, ...last];
};

const getGeoBox = (geom) => {
  const boxes = [];
  toList(geom).forEach(shape => {
    const numbers = toList(shape?.coordinates).flat(Infinity);
    if (numbers.length < 2) return;
    const x = numbers.filter((n, i) => i % 2 === 0);
    const y = numbers.filter((n, i) => i % 2 === 1);
    if (numbers.every(n => n === 0)) return;
    boxes.push([Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)].join('|'));
  });
  return boxes;
};

const byRole = (a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role)
  || a.organisationObject.default.localeCompare(b.organisationObject.default);

/** A GeoNetwork 4 hit in the record shape of the GeoNetwork 3 search. SNIG keeps the contact order of the record. */
const toRecord = (hit, snig) => {
  const src = hit._source || {};
  const contacts = toList(src.contactForResource).filter(c => c?.organisationObject?.default);
  const date = (value) => (snig ? toList(value).slice().sort().pop() : toList(value)[0]);
  return {
    'geonet:info': { uuid: src.uuid || hit._id },
    title: src.resourceTitleObject?.default,
    abstract: src.resourceAbstractObject?.default,
    responsibleParty: (snig ? contacts : contacts.sort(byRole))
      .map(c => `|resource|${clean(c.organisationObject.default)}`),
    creationDate: date(src.creationDateForResource),
    publicationDate: date(src.publicationDateForResource),
    revisionDate: date(src.revisionDateForResource),
    ...(snig ? { geographicCoverageDesc: src.geographicCoverageDesc } : null),
    topicCatLang: toList(src.cl_topic).map(t => TOPICS[t?.key] || t?.default).filter(Boolean).join(', '),
    geoBox: getGeoBox(src.geom),
    link: toList(src.link)
      .filter(l => l?.urlObject?.default)
      .map(l => [clean(l.nameObject?.default), clean(l.descriptionObject?.default), l.urlObject.default,
        clean(l.protocol), clean(l.mimeType)].join('|'))
  };
};

const toDimension = (aggregations, names) => names.map(name => [name, FACETS[name]]).map(([name, facet]) => ({
  '@name': name,
  '@label': facet.label,
  category: (aggregations?.[name]?.buckets || []).map(b => ({
    '@value': String(b.key),
    '@label': facet.strings?.[b.key] || String(b.key),
    '@count': String(b.doc_count)
  }))
}));

const aggregation = (field, size) => ({ terms: { field, size } });

/** The calls of dataProvider on the search API of GeoNetwork 4. */
const geonetwork4Provider = (apiUrl, catalog = null, httpClient = fetchJson, loggedUser = null) => {

  const snig = isSnigUrl(apiUrl);

  const get = (path) => httpClient(`${apiUrl}${path}`, undefined, loggedUser).then(({ json }) => json);

  const search = (body) => httpClient(`${apiUrl}${SEARCH_PATH}`, {
    method: 'POST',
    body: JSON.stringify(body)
  }, loggedUser).then(({ json }) => json);

  const facetNames = Object.keys(FACETS).filter(name => !(snig && SNIG_FACETS[name]));

  const searchCatalog = ({ from = 1, to = 20, sortBy, sortOrder, ...params }) => {
    const all = { ...(catalog?.defaultFilters || null), ...params };
    const uris = snig ? regionUris(all.geometry) : [];

    return Promise.all(uris.map(uri => get(regionPath(uri)))).then(answers => search({
      from: from - 1,
      size: to - from + 1,
      track_total_hits: true,
      query: buildQuery(all, snig, answers.map(regions => regions?.[0]).filter(Boolean)),
      sort: buildSort(sortBy, sortOrder),
      ...(snig ? snigSort(sortBy, sortOrder) : null),
      aggs: {
        ...Object.fromEntries(facetNames.map(name => [name, aggregation(FACETS[name].field, 100)])),
        ...(snig ? snigAggregations() : null)
      },
      _source: snig ? [...SOURCE, 'geographicCoverageDesc'] : SOURCE
    })).then(json => {
      if (!json?.hits) return null;
      const metadata = json.hits.hits.map(hit => toRecord(hit, snig));
      const dimension = [
        ...toDimension(json.aggregations, facetNames),
        ...(snig ? snigDimensions(json.aggregations) : [])
      ];
      return {
        '@from': from,
        '@to': from + metadata.length - 1,
        summary: { '@count': json.hits.total.value, dimension },
        metadata
      };
    });
  };

  const searchCatalogSNIG = (params) => {
    if (!snig || catalog?.overrideDefaultFilter === true) return searchCatalog(params);
    return searchCatalog({ type: 'dataset or series', ...params });
  };

  const searchAnySNIG = (query) => {
    const text = (query || '').trim();
    if (!snig || !text) return searchAny({ query: text });
    return search(snigSuggestBody(text)).then(json => [text, snigSuggestions(json, text)]);
  };

  const searchAny = (filter) => {
    const text = (filter?.query || '').trim();
    const name = filter?.field || 'anylight';
    const isText = TEXT_PARAMS.includes(name);
    const field = isText ? FIELDS.keyword : (FIELDS[name] || name);

    return search({
      size: isText && text ? 20 : 0,
      query: text && isText ? prefixQuery(text) : { match_all: {} },
      aggs: { values: aggregation(field, 1000) },
      _source: ['resourceTitleObject.default']
    }).then(json => {
      const values = (json?.aggregations?.values?.buckets || []).map(b => String(b.key));
      const titles = (json?.hits?.hits || []).map(h => h._source?.resourceTitleObject?.default).filter(Boolean);
      const words = fold(text).split(/\s+/).filter(Boolean);
      const unique = new Map([...values, ...titles].reverse().map(value => [fold(value), value]));
      const matches = [...unique.values()].reverse().filter(value => {
        const parts = fold(value).split(/[^\p{L}\p{N}]+/u);
        return words.every(word => parts.some(part => part.startsWith(word)));
      });
      return [text, text ? matches.slice(0, 20) : matches];
    });
  };

  return {
    getCodeList: get,
    searchAny,
    searchAnySNIG,
    searchRegions: ({ filter, rows }) => (snig ? get(regionsPath(filter, rows)) : Promise.resolve([])),
    searchCatalog,
    searchCatalogSNIG
  };
};

export default geonetwork4Provider;
