import React from 'react';

import MorphFilter from './Filters/MorphFilter';


const Filters = ({url, geonetwork_version, float_labels, filters, filtersItems, onFilterChange}) => {

  const _filters = filters || [];

  return (
    <React.Fragment>
      {_filters.map((f, index) => 
        <div key={index} className="col-12 mt-2">
          <MorphFilter config={{...f, url, geonetwork_version, float_labels}} items={filtersItems[f.id] || null} onChange={(e) => onFilterChange(f.id, e)} />
        </div>
      )}
    </React.Fragment>
  );
}

Filters.getQueryParameters = (filters, filtersItems) => {
  const params = {};
  filters.forEach(f => {
    if (f.id && filtersItems[f.id]?.length) {
      const vals = MorphFilter.getQueryParameters(filtersItems[f.id], f);
      if (vals?.length) {
        if (Array.isArray(f.query)) {
          f.query.forEach((query, index) => {
            if (vals[index]) {
              params[query] = [vals[index]];
            }
          });          
        } else {
          if (Array.isArray(vals)) {
            params[f.query] = [...vals];
          } else {
            params[f.query] = vals;
          }
        }
      }
    }
  });
  return params;
}

export default Filters;