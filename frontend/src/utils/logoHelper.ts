export const getTeamLogo = (teamName: string): string => {
  const normalized = teamName.toLowerCase().trim();
  
  const mapping: { [key: string]: string } = {
    'real madrid': 'real_madrid.png',
    'fc barcelona': 'fc_barcelona.png',
    'barcelona': 'fc_barcelona.png',
    'atlético madrid': 'atletico.png',
    'atletico madrid': 'atletico.png',
    'atlético de madrid': 'atletico.png',
    'real sociedad': 'real_sociedad.png',
    'villarreal': 'villarreal.png',
    'real betis': 'betis.png',
    'betis': 'betis.png',
    'athletic club': 'athletic.png',
    'athletic': 'athletic.png',
    'sevilla fc': 'sevilla.png',
    'sevilla': 'sevilla.png',
    'osasuna': 'osasuna.png',
    'girona fc': 'girona.png',
    'girona': 'girona.png',
    'rayo vallecano': 'rayo.png',
    'rayo': 'rayo.png',
    'celta de vigo': 'celta.png',
    'celta': 'celta.png',
    'valencia cf': 'valencia.png',
    'valencia': 'valencia.png',
    'getafe cf': 'getafe.png',
    'getafe': 'getafe.png',
    'rcd mallorca': 'mallorca.png',
    'mallorca': 'mallorca.png',
    'ud las palmas': 'las_palmas.png',
    'las palmas': 'las_palmas.png',
    'deportivo alavés': 'alaves.png',
    'alavés': 'alaves.png',
    'alaves': 'alaves.png',
    'granada cf': 'granada.png',
    'granada': 'granada.png',
    'cádiz cf': 'cadiz.png',
    'cádiz': 'cadiz.png',
    'cadiz': 'cadiz.png',
    'ud almería': 'almeria.png',
    'almería': 'almeria.png',
    'almeria': 'almeria.png'
  };

  const filename = mapping[normalized] || 'default_logo.png';
  return `/logos/${filename}`;
};
