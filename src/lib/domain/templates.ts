// Template filling shared by server and browser.
/** Fill a template; unresolved placeholders stay visible as {{key}} and are reported. */
export function fillTemplate(text: string, values: Record<string, string | null | undefined>) {
	const missing = new Set<string>();
	const out = text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, key: string) => {
		const v = values[key];
		if (v === undefined || v === null || String(v).trim() === '') {
			missing.add(key);
			return m;
		}
		return String(v);
	});
	return { text: out, missing: [...missing] };
}

// Default French outreach templates. Placeholders use {{name}} syntax.
export const PLACEHOLDERS: { key: string; label: string }[] = [
	{ key: 'destinataire', label: 'Nom du décideur (syndic, entreprise)' },
	{ key: 'immeuble', label: "Nom ou adresse de l'immeuble / du site" },
	{ key: 'adresse_site', label: "Adresse du lieu d'intervention" },
	{ key: 'ville', label: 'Ville du site' },
	{ key: 'jour', label: 'Jour proposé' },
	{ key: 'creneau', label: 'Créneau proposé (matin, après-midi…)' },
	{ key: 'prix', label: 'Prix proposé HT' },
	{ key: 'passage_proche', label: 'Phrase « je passe déjà près de chez vous » (remplie seulement si c’est vrai)' },
	{ key: 'lots', label: 'Nombre de lots de la copropriété' },
	{ key: 'mon_nom', label: 'Votre nom' },
	{ key: 'mon_entreprise', label: 'Votre entreprise' },
	{ key: 'mon_telephone', label: 'Votre téléphone' }
];

export const DEFAULT_TEMPLATES = [
	{
		name: 'Premier contact syndic',
		subject: "Entretien des parties communes – {{immeuble}}",
		body: `Bonjour,

Je suis {{mon_nom}}, agent d'entretien indépendant ({{mon_entreprise}}). J'interviens déjà chaque semaine dans plusieurs copropriétés à proximité de {{adresse_site}}.

Je pourrais assurer l'entretien des parties communes de {{immeuble}} le {{jour}} {{creneau}}, pour {{prix}} HT par passage.

Seriez-vous d'accord pour que je vous transmette une proposition détaillée ?

Si vous ne souhaitez plus recevoir de messages de ma part, il vous suffit de me le dire en réponse à ce courriel.

Bien cordialement,
{{mon_nom}}
{{mon_telephone}}`
	},
	{
		name: 'Premier contact bureaux',
		subject: 'Nettoyage de vos bureaux – {{ville}}',
		body: `Bonjour,

Je suis {{mon_nom}} ({{mon_entreprise}}) et j'assure l'entretien de bureaux et de parties communes dans votre secteur.

Je passe déjà dans le quartier le {{jour}} et je pourrais intervenir dans vos locaux {{creneau}}, pour {{prix}} HT par passage.

Puis-je vous appeler quelques minutes pour en parler ?

Si vous ne souhaitez plus être contacté, répondez simplement « stop » à ce message.

Cordialement,
{{mon_nom}}
{{mon_telephone}}`
	}
];

