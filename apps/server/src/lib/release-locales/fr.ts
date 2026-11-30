import type { ReleaseLocale } from "../release-content";

const locale = {
  ui: {
    allReleases: "Toutes les versions",
    backToReleases: "Retour aux versions",
    firstRelease: "Ceci est la première version",
    historyDescription:
      "Ouvrez l’historique pour voir toutes les étiquettes publiées.",
    latestRelease: "Vous êtes sur la plus récente",
    metaDescription: "Notes officielles de chaque version étiquetée de Pinar.",
    next: "Suivante",
    pageDescription:
      "Chaque note correspond à une version publiée ou préparée pour la prochaine sortie, sans y mêler du travail hors de ce périmètre.",
    pageTitle: "Nouveautés de Pinar",
    previous: "Précédente",
    releaseNavigation: "Navigation des versions",
    releaseNotFound: "Version introuvable",
    releaseNotFoundDescription:
      "Cette version n’est pas dans l’historique publié.",
    upcomingRelease: "Prochaine version · pas encore publiée",
    viewDetails: "Voir les détails",
    whatChanged: "Ce qui a changé",
  },
  releases: {
    "v0.11.2": {
      changes: {
        "release-integration-checks": {
          description:
            "Les tests de la version s’exécutent une seule fois sur la demande d’intégration, avant l’arrivée des changements sur la branche principale.",
          title: "Validation de la version avant la fusion",
        },
        "test-directory-cleanup": {
          description:
            "Les tests d’installation et de navigateur suppriment les répertoires temporaires qu’ils créent et conservent les fichiers de diagnostic en cas d’échec.",
          title: "Nettoyage après les tests automatisés",
        },
      },
      summary:
        "Cette mise à jour améliore la validation des versions et le nettoyage des fichiers temporaires des tests automatisés.",
      title: "Mise à jour de maintenance",
    },
    "v0.11.1": {
      changes: {
        "desktop-release-windows": {
          description:
            "Mettez à jour l’application sur macOS, Windows ou Linux pour profiter des changements de la v0.11.0 sur ordinateur ; cette version corrige la compilation de l’installeur Windows qui a empêché la publication de la version bureau de la v0.11.0.",
          title: "Applications de bureau pour macOS, Windows et Linux",
        },
      },
      summary:
        "Les applications pour macOS, Windows et Linux sont maintenant publiées avec tout ce qui a été annoncé dans la v0.11.0 ; cette version corrige la compilation de l’installeur Windows qui a empêché la publication de la version bureau de la v0.11.0.",
      title: "Les changements de la v0.11.0, maintenant sur votre bureau",
    },
    "v0.11.0": {
      changes: {
        "public-source-licensing": {
          description:
            "Le code source est publié sur github.com/zommehq/pinar sous la Functional Source License, Version 1.1, MIT Future License (FSL-1.1-MIT) : c’est du code source public, qui devient une licence MIT deux ans après chaque version. Pinar Cloud demande maintenant une nouvelle acceptation des termes de 2026-11-27. Les scripts d’installation vérifient le manifeste de publication et le sha256 de chaque artefact avant toute installation ou exécution.",
          title: "Le code source de Pinar est public",
        },
        "assistant-code-mode": {
          description:
            "Avec PINAR_ASSISTANT_CODE_MODE=on, l’assistant dirige ses outils via le mode code, et le MCP local en devient désormais le défaut : le catalogue liste uniquement pinar.search et pinar.execute, les agents écrivent du JavaScript avec jusqu’à 50 tentatives d’écriture par exécution (les écritures prennent effet immédiatement et ne sont pas transactionnelles ; le résultat compte celles qui ont réussi), chaque exécution est plafonnée à un script de 20 000 caractères et à 128 appels à l’hôte, et un script qui échoue retourne une erreur portant le statut, le code, les écritures et les appels au hôte plutôt qu’un résultat réussi. Les deux mêmes outils sont disponibles dans Pinar Cloud avec PINAR_MCP_CODE_MODE=on ; PINAR_MCP_CODE_MODE=off restaure le catalogue classique.",
          title: "Mode code dans l’assistant et le MCP",
        },
        "assistant-sequence-cards": {
          description:
            "Les questions et confirmations ne s’entassent plus dans un unique composer : l’assistant les pose une à une, avec un compteur de pas (Étape n sur m), une navigation précédente et suivante, un bouton passer et une réponse en texte libre, pour que vous traversiez la liste une carte à la fois.",
          title: "Posez et confirmez pas à pas",
        },
        "assistant-history-polish": {
          description:
            "Les tours rejoués conservent le texte de la question, l’historique enregistre si le texte d’une carte a été écrit par le modèle ou est un repli au lieu d’être supprimé, un préambule riche en GFM ne duplique plus la question, et une réponse qui affirme une proposition que le tour n’a pas créée est signalée sous la réponse. Le prompt demande maintenant les choix comme une carte (et non des options en texte), conserve une réponse qui demande et une confirmation suivante dans l’historique, et répond sans outils au dernier pas d’un tour ; ses messages s’alignent sur la zone de prompt, la corbeille a sa propre surface de survol, et la chaîne de repli OpenAI gagne un modèle de plus.",
          title: "Un assistant plus fidèle",
        },
        "ai-settings-model-list": {
          description:
            "Les réglages d’IA proposent la liste des modèles réellement exposés par votre endpoint, avec le texte libre comme alternative. Les modèles sont filtrés par type (un modèle de langage pour l’assistant, un modèle de transcription pour la voix), les types inconnus n’empêchent plus un modèle de rester visible dans les champs, et l’enregistrement de « Désactivée » confirme que l’IA est désactivée sans demander de clé. Enregistrer sans tester ne prétend plus à une connexion testée. Les appels locaux vers l’endpoint OpenCode Go envoient désormais l’en-tête de session, ce qui permet au chat, à la transcription, à la liste des modèles, aux tests de connexion et aux descriptions des images des pins de fonctionner.",
          title: "Une liste de modèles qui s’adapte à votre endpoint",
        },
        "voice-recording-bar": {
          description:
            "L’éditeur de commentaire de pin affiche maintenant la barre d’enregistrement avec l’onde et le temps écoulé sur la limite (« Ns / 120s »), comme l’extension, et la mesure s’éteint proprement lorsque l’enregistrement se termine.",
          title: "Une barre vocale qui correspond à l’extension",
        },
        "cloud-shot-privacy": {
          description:
            "Une capture n’est maintenant servie qu’à la session qui l’a créée : le cache sur les liens est privé, le serveur assemble l’URL de la capture, et Pinar Cloud ne fait plus confiance à l’ID de capture ni à la taille en octets fournis par le client. Les 404 d’image et les lectures authentifiées par jeton ne sont plus mises en cache, et chaque session réserve atomiquement son ID avant de toucher à son image.",
          title: "Les captures cloud restent privées pour leurs sessions",
        },
        "local-collections-api": {
          description:
            "Le serveur local répond maintenant à GET /api/collections/:id, afin que les scripts et les outils récupèrent une collection plutôt que de seulement la lister ou la créer à l’aveugle. La CLI et l’application de la barre des tâches épinglent aussi le bind du serveur local sur 127.0.0.1 même quand l’environnement exporte HOST ou NITRO_HOST, pour qu’il reste accessible depuis sa seule machine. Lors d’une installation EdgeR auto-hébergée, l’installeur ajoute désormais les hosts derrière AI_BASE_URL et S3_ENDPOINT (https seulement, sans doublon) à la liste allowNet d’égress du manifeste déployé.",
          title: "Lire une collection en local, avec des hosts serveur plus étroits",
        },
      },
      summary:
        "L’assistant pose maintenant ses questions et ses confirmations pas à pas, reste fidèle dans l’historique et répond même à la limite de pas. Le MCP local fonctionne en mode code par défaut, et Pinar Cloud l’offre avec PINAR_MCP_CODE_MODE=on ; les réglages d’IA proposent une liste de modèles filtrée, la barre vocale correspond à l’extension, les captures cloud restent privées pour leurs sessions, et le code source de Pinar est public sous FSL-1.1-MIT — avec une nouvelle acceptation requise dans Pinar Cloud.",
      title:
        "Un assistant qui pose ses questions pas à pas, un MCP en mode code et un code source public pour Pinar",
    },
    "v0.10.1": {
      changes: {
        "assistant-history-view": {
          description:
            "L’historique des conversations remplit le panneau de l’assistant, avec Retour, une mise en évidence de la conversation en cours et les états de chargement, vide et de nouvelle tentative.",
          title: "Ouvrir l’historique dans sa propre vue",
        },
        "assistant-history-preservation": {
          description:
            "Votre brouillon, votre position de lecture et la réponse en cours restent intacts pendant que l’historique est ouvert. Échap ferme la confirmation de suppression séparément de l’historique, y compris sur les écrans étroits.",
          title: "Revenir sans perdre sa place",
        },
      },
      summary: "Parcourez les conversations sans encombrer la réponse en cours.",
      title: "L’historique des conversations dans sa propre vue",
    },
    "v0.10.0": {
      changes: {
        "assistant-batches": {
          description:
            "L’assistant regroupe les déplacements de sessions et les suppressions de collections en une seule proposition. Ouvrez la liste complète, filtrez-la et retirez des éléments avant de confirmer. Mettre à jour la sélection crée une nouvelle proposition sans l’exécuter. Supprimer des collections conserve leurs sessions et leurs épingles dans la Boîte de réception.",
          title: "Examiner un lot et le confirmer une seule fois",
        },
        "assistant-batch-results": {
          description:
            "Chaque lot affiche l’avancement et le résultat de ses éléments. Quand certains éléments échouent, vous pouvez préparer une nouvelle proposition pour les éléments dont l’échec est établi ou qui n’ont pas été tentés, sans répéter les réussites. L’annulation reste disponible pour les déplacements terminés. Si un résultat est incertain, vérifiez-le avant de réessayer ; aucune nouvelle tentative automatique n’est proposée.",
          title: "Suivre l’avancement et examiner les résultats partiels",
        },
        "assistant-response-order": {
          description:
            "Les cartes de proposition s’affichent avant l’explication complète, y compris pendant que l’assistant écrit encore. Vous pouvez confirmer une proposition prête pendant que le texte continue. Arrêter la réponse garde la proposition déjà préparée disponible, et la position de défilement que vous avez choisie est conservée.",
          title: "Lire l’explication après les cartes de proposition",
        },
        "capture-export-order": {
          description:
            "Le contexte de session copié liste ses captures dans l’ordre de création, avec le texte de page correspondant, les épingles et les références du viewer regroupés. Les identifiants des captures et des épingles sont conservés.",
          title: "Copier les captures dans l’ordre de création",
        },
      },
      summary:
        "Examinez et confirmez les lots une seule fois, suivez chaque résultat et lisez l’explication après les cartes de proposition. Les captures copiées conservent leur ordre de création.",
      title: "Une confirmation par lot",
    },
    "v0.9.8": {
      changes: {
        "macos-install-launcher": {
          description:
            "L’application macOS distribuée inclut désormais le lanceur normal, de sorte qu’après avoir quitté Pinar, la réouverture se comporte normalement. L’installateur, exécuté depuis un checkout, vous demande de quitter Pinar avant de le remplacer lorsqu’il est en cours d’exécution, puis vérifie que la version attendue a réellement démarré ; si ce n’est pas le cas, il indique ce qu’il a trouvé au lieu de paraître réussi.",
          title: "L’application macOS se rouvre normalement et l’installateur vérifie la nouvelle version",
        },
        "agent-session-start": {
          description:
            "Dans le dépôt Pinar, démarrer une nouvelle session d’agent n’affiche plus d’erreur provenant d’un hook de projet qui pointait vers un script qui n’existe plus. Pinar continue de démarrer le serveur local comme avant.",
          title: "Les sessions d’agent du dépôt Pinar démarrent sans l’erreur du hook ancien",
        },
      },
      summary:
        "L’application macOS distribuée inclut désormais le lanceur normal, de sorte que quitter Pinar et le rouvrir se comportent normalement. L’installateur, exécuté depuis un checkout, demande de quitter Pinar d’abord et vérifie que la nouvelle version a réellement démarré. Dans le dépôt Pinar, les nouvelles sessions d’agent démarrent sans l’erreur du hook ancien.",
      title: "Une application macOS qui se rouvre normalement, un installateur qui vérifie la nouvelle version et des sessions d’agent plus propres",
    },
    "v0.9.7": {
      changes: {
        "collection-access": {
          description:
            "Les liens de partage et les collaborateurs utilisent une seule boîte de dialogue avec des squelettes pendant le chargement, des états vides clairs et des cartes adaptatives. Les liens publiés gardent les actions Copier et Révoquer regroupées.",
          title: "Gérer l’accès aux collections dans une seule boîte de dialogue",
        },
        "assistant-state": {
          description:
            "Le bouton de l’en-tête reste mis en évidence tant que le panneau de l’assistant est ouvert, y compris après que le curseur s’est éloigné.",
          title: "Voir quand l’assistant est ouvert",
        },
        "pricing-clarity": {
          description:
            "Le badge de prix régional est placé avec l’offre Pro, et les détails de l’essai ainsi que la comparaison des forfaits sont plus faciles à lire. Les prix et les règles de l’essai ne changent pas.",
          title: "Trouver les prix régionaux et les détails de l’essai",
        },
        "agent-connections": {
          description:
            "Les sessions MCP antérieures continuent de fonctionner lorsque les requêtes atteignent un autre processus du serveur. Les limites de connexion sont partagées de façon équitable entre les comptes.",
          title: "Garder les connexions des agents fonctionnelles entre les processus",
        },
        "desktop-updates": {
          description:
            "La publication d’une mise à jour refuse un manifeste macOS ou Windows dont la version diffère de l’étiquette de version avant d’envoyer un quelconque fichier. Les versions locales de prépublication sont vérifiées par rapport à leur propre version de produit.",
          title: "Vérifier les versions des mises à jour de bureau avant publication",
        },
        "legal-links": {
          description: "L’adresse /legal mène désormais directement aux conditions d’utilisation.",
          title: "Ouvrir les conditions depuis l’adresse légale",
        },
      },
      summary:
        "Le partage des collections et la gestion des collaborateurs ont des états de chargement et des états vides plus clairs. Le bouton de l’assistant reste mis en évidence tant que son panneau est ouvert, les détails des prix sont plus faciles à trouver, les connexions des agents sont plus fiables et les métadonnées des mises à jour de bureau sont vérifiées avant publication.",
      title: "Un accès aux collections plus clair et des mises à jour de bureau plus sûres",
    },
    "v0.9.6": {
      changes: {
        "assistant-stop": {
          description:
            "Arrêter l’assistant interrompt maintenant aussi la réponse sur le serveur, au lieu de la laisser continuer et bloquer la conversation. La réponse partielle est conservée et marquée comme arrêtée. Rouvrir une conversation pendant une réponse indique que l’assistant est toujours en train de répondre.",
          title: "Arrêter interrompt aussi la réponse sur le serveur",
        },
        "assistant-preferences": {
          description:
            "L’assistant web de Pinar Cloud peut proposer de modifier vos préférences. La proposition présente chaque préférence modifiée, avec l’ancienne et la nouvelle valeur, pour confirmation. Vous pouvez ensuite annuler le changement. Cette fonction n’est pas disponible dans l’assistant local.",
          title: "Confirmez et annulez les changements de préférences dans Pinar Cloud",
        },
        "api-key-scope-picker": {
          description:
            "Dans Paramètres → Clés d’API, choisissez Lecture, Gestion du contenu, Complète ou Personnalisée lors de la création d’une clé. L’option Personnalisée permet de choisir Lecture et Écriture pour chaque ressource. La liste affiche le profil ou le nombre de scopes de chaque clé et la clé qui l’a créée. L’Historique présente les créations et révocations.",
          title: "Choisissez les scopes des clés d’API dans les Paramètres",
        },
        "cloud-mcp-account-tools": {
          description:
            "Avec les scopes correspondants, les clés d’API peuvent créer, lister et révoquer des clés enfants via le MCP de Pinar Cloud, lister, inviter et révoquer les collaborateurs des collections, lister les partages et lire et modifier les préférences de livraison. Une clé enfant ne peut avoir plus d’accès ni une expiration plus tardive que sa clé parente ; révoquer une clé révoque aussi ses enfants, et les actions sont consignées dans un historique d’audit. Les invitations sont limitées à 20 par heure et par compte, et seule la personne invitée peut accepter. L’assistant web peut lire les partages, préférences et collaborateurs, mais ne peut ni gérer les clés ni inviter des collaborateurs.",
          title: "Plus d’outils de compte via le MCP de Pinar Cloud",
        },
        "sign-in-errors": {
          description:
            "Les erreurs de connexion s’affichent désormais dans votre langue sur le site, dans le formulaire sans JavaScript et dans l’extension. Un code incorrect reçoit la même réponse, quel que soit son état. Si l’extension n’a pas été installée depuis une source officielle, elle explique comment la réinstaller depuis le Chrome Web Store.",
          title: "Les erreurs de connexion dans votre langue",
        },
        "security-hardening": {
          description:
            "Les liens de partage publics affichent uniquement les éléments appartenant à la personne qui les a partagés. Votre clé de fournisseur d’IA enregistrée n’est envoyée qu’à l’adresse pour laquelle elle a été enregistrée. L’extension continue d’utiliser le Pinar local qui a prouvé son identité, plutôt qu’un autre processus sur un port voisin, et coupe le microphone quand la clé du fournisseur est supprimée. Les envois vocaux trop volumineux sont refusés avant leur lecture.",
          title: "Partages, clés enregistrées et voix mieux protégés",
        },
        "desktop-downloads": {
          description:
            "Si vous utilisez v0.9.5 ou une version antérieure, cette mise à jour ne sera pas automatique : réinstallez une fois avec le script d’installation ou l’installateur de pinar.dev ; les mises à jour seront ensuite de nouveau automatiques. Les téléchargements et mises à jour automatiques de l’application de bureau proviennent maintenant de releases.pinar.dev. L’application Windows utilise le nouvel environnement d’exécution Bun et reconnaît plus sûrement sa propre instance en cours d’exécution.",
          title: "Les mises à jour de bureau nécessitent une réinstallation",
        },
      },
      summary:
        "Arrêter interrompt désormais l’assistant sur le serveur, Pinar Cloud permet de modifier les préférences avec confirmation et annulation, et les Paramètres proposent des scopes et un historique pour les clés d’API. MCP Cloud offre plus d’outils de compte, les erreurs de connexion sont dans votre langue, la sécurité est renforcée et les téléchargements de bureau passent à releases.pinar.dev. Si vous utilisez v0.9.5 ou une version antérieure, cette mise à jour ne sera pas automatique : réinstallez une fois avec le script d’installation ou l’installateur de pinar.dev ; les mises à jour seront ensuite de nouveau automatiques.",
      title: "Un arrêt qui arrête vraiment, des scopes de clés dans les Paramètres et plus d’outils MCP Cloud",
    },
    "v0.9.5": {
      changes: {
        "sign-in-without-js": {
          description:
            "La connexion avec le code reçu par e-mail fonctionne même si la page ne finit pas de charger, par exemple avec un ancien navigateur, une connexion lente ou JavaScript bloqué. Les formulaires sont envoyés directement et la page revient avec l’étape suivante ou le message d’erreur. Votre e-mail n’apparaît pas dans l’adresse de la page.",
          title: "Connectez-vous par e-mail même si la page ne finit pas de charger",
        },
        "api-keys": {
          description:
            "Dans les Paramètres, « Accès des agents » s’appelle désormais « Clés d’API » : la même clé sert aux agents via MCP et aux intégrations par API. Lors de la création d’une clé, vous pouvez choisir « Sans expiration » ou n’importe quelle date dans le sélecteur, au lieu de l’ancienne limite de 90 jours.",
          title: "Des clés d’API avec une expiration au choix",
        },
        "api-key-scopes": {
          description:
            "Les autorisations Lecture, Gestion, Partage et Complète des clés d’API fonctionnent désormais comme des scopes sur les projets, collections, lots, sessions, pins, commentaires et partages. Les clés existantes conservent exactement leurs accès. Dans le MCP de Pinar Cloud, chaque clé ne voit que les outils autorisés par ses permissions ; vous pouvez aussi limiter cette liste avec ?toolsets= dans l’adresse du MCP. Les erreurs comportent un code stable que vos intégrations peuvent reconnaître. Les nouvelles clés commencent par pinar_ak_ ; les anciennes, par pak_, restent valides.",
          title: "Les clés d’API fonctionnent désormais avec des scopes",
        },
        "voice-web": {
          description:
            "Dans l’application web, vous pouvez enregistrer un commentaire vocal sur un pin et dans l’assistant. Arrêter l’enregistrement insère le texte transcrit dans le champ pour que vous le relisiez, sans l’envoyer automatiquement.",
          title: "Enregistrez des commentaires vocaux dans l’application web",
        },
        "assistant-panel": {
          description:
            "Le panneau de l’assistant a été repensé : la conversation suit la réponse au fil de son arrivée, les suggestions deviennent des boutons et les propositions de modification présentent la confirmation plus clairement. Chaque réponse finale dispose de l’action Copier.",
          title: "Une conversation avec l’assistant plus facile à suivre",
        },
        "extension-voice": {
          description:
            "Dans l’extension, lorsque le nettoyage de la transcription est activé, le texte nettoyé est appliqué directement au commentaire, sans étape de suggestion. L’option se trouve dans l’onglet Capture et, pendant l’enregistrement, le bouton d’envoi laisse place au bouton d’arrêt.",
          title: "La transcription nettoyée arrive directement dans le commentaire de l’extension",
        },
        "windows-tray": {
          description:
            "Sous Windows, l’application de la zone de notification remplace un serveur local d’une autre version déjà en cours d’exécution, au lieu de rester liée à lui.",
          title: "L’application Windows remplace un serveur local d’une autre version",
        },
      },
      summary:
        "Les clés d’API conservent leurs autorisations existantes, désormais implémentées sous forme de scopes, et proposent une expiration au choix. L’application web reçoit les commentaires vocaux et un panneau de l’assistant repensé. La connexion par e-mail fonctionne même si la page ne finit pas de charger, la voix dans l’extension devient plus directe et l’application Windows remplace un serveur local d’une autre version.",
      title: "Clés d’API, commentaires vocaux dans l’application web et connexion plus fiable",
    },
    "v0.9.4": {
      changes: {
        "cloud-own-endpoint-removed": {
          description:
            "Pinar Cloud ne propose plus votre propre endpoint d’IA dans Paramètres → Assistant IA. L’assistant, la transcription vocale, les étapes écrites de reproduction, la recherche dans les pins et le choix automatique de la collection utilisent toujours l’IA de Pinar, avec des crédits, et « Utiliser les crédits Pinar » n’apparaît plus. Les endpoints et les clés d’API enregistrés dans Pinar Cloud sont supprimés avec cette version. L’application locale continue d’utiliser l’endpoint d’IA que vous y configurez.",
          title: "Votre propre endpoint d’IA quitte Pinar Cloud",
        },
        "ai-legal-shorter": {
          description:
            "La Politique de confidentialité, les Conditions d’utilisation et la page Prestataires et sous-traitants ne décrivent plus votre propre endpoint, et leur section IA est plus courte : pour les données de tiers dans ce que vous capturez, vous êtes le responsable du traitement et répondez de sa base légale, y compris lorsque vous utilisez les fonctions d’IA de Pinar Cloud, et Pinar traite ce contenu en tant que sous-traitant. Si vous utilisez Pinar Cloud, vous acceptez à nouveau les documents mis à jour.",
          title: "Section IA plus courte dans les documents juridiques",
        },
        "mobile-viewer-settings": {
          description:
            "Sur téléphone, le lien de la page dans la visionneuse de captures est coupé par des points de suspension dans son espace et rouvre la page, au lieu de se trouver sous les boutons de la visionneuse. Dans les Paramètres, chaque ligne affiche son titre et sa description au-dessus du champ, qui occupe toute la largeur, et l’avis d’enregistrement ne couvre plus le bouton Enregistrer. Sur les écrans plus grands, rien ne change.",
          title: "Lien de la page et lignes des Paramètres corrigés sur téléphone",
        },
      },
      summary:
        "Pinar Cloud ne propose plus votre propre endpoint d’IA, et les clés enregistrées sont supprimées. Les documents juridiques ont une section IA plus courte, avec une nouvelle acceptation pour Pinar Cloud. Sur téléphone, le lien de la page dans la visionneuse de captures et les lignes des Paramètres fonctionnent à nouveau.",
      title: "L’IA de Pinar Cloud uniquement avec des crédits, et des conditions d’IA plus courtes",
    },
    "v0.9.3": {
      changes: {
        "collection-create-waits": {
          description:
            "Dans le workspace, ouvrir « Nouvelle collection » avant le chargement de vos projets ne ferme plus la boîte de dialogue sans rien créer et ne perd plus le nom saisi : « Créer » reste désactivé jusqu’au chargement du projet, et le nom reste dans le champ.",
          title: "Nouvelle collection attend le chargement de vos projets",
        },
        "byok-own-address-ignored": {
          description:
            "Un endpoint personnel enregistré avec l’adresse de Pinar lui-même (pinar.dev) n’est plus utilisé par l’assistant ni par les autres fonctions d’IA : ces requêtes passent par l’IA de Pinar et utilisent des crédits. Pour utiliser votre propre endpoint, enregistrez son URL dans Paramètres → Assistant IA.",
          title: "Un endpoint personnel avec l’adresse de Pinar n’est plus utilisé",
        },
      },
      summary:
        "« Créer » dans la boîte de dialogue de nouvelle collection attend le chargement de vos projets et garde le nom saisi. Un endpoint personnel enregistré avec l’adresse de Pinar n’est plus utilisé, et ces requêtes passent par l’IA de Pinar avec des crédits.",
      title: "Nouvelle collection attend le chargement de vos projets",
    },
    "v0.9.2": {
      changes: {
        "assistant-panel-steps": {
          description:
            "Pendant que l’assistant travaille, le panneau montre ce qu’il fait, avec chaque consultation comme une étape : une étape terminée reçoit une coche, et une étape qui a échoué indique « non terminé ». Quand la réponse arrive, les étapes se replient en une ligne, comme « 3 étapes », que vous pouvez ouvrir. Après 20 secondes sans progrès, le panneau indique que cela prend plus de temps que d’habitude. Arrêter une réponse garde ce qui était déjà écrit et la marque « Réponse interrompue », avec « Réessayer ». Les blocs de code des réponses ont un bouton pour copier, une réponse qui échoue montre « Réessayer » sous forme d’icône à côté du message, et le manque de crédits s’affiche dans une carte à part avec le lien pour en acheter.",
          title: "L’assistant montre chaque étape et garde les réponses interrompues",
        },
        "sidebar-count-cap": {
          description:
            "Dans la barre latérale du workspace, un nombre de sessions supérieur à 999 s’affiche désormais « 999+ » et ne recouvre plus le nom ni le bouton d’actions, sur mobile comme sur les écrans plus grands. Les lecteurs d’écran annoncent toujours le nombre complet.",
          title: "Les nombres au-delà de 999 s’affichent 999+ dans la barre latérale",
        },
      },
      summary:
        "Le panneau de l’assistant affiche chaque consultation comme une étape, replie les étapes quand la réponse arrive, prévient quand cela prend plus de temps que d’habitude et conserve la réponse interrompue avec la possibilité de réessayer. Dans la barre latérale, les nombres au-delà de 999 s’affichent « 999+ ».",
      title: "L’assistant montre chaque étape et garde les réponses interrompues",
    },
    "v0.9.1": {
      changes: {
        "byok-test-before-save": {
          description:
            "Dans Paramètres → Assistant IA, « Tester et enregistrer » teste l’URL, la clé et les modèles saisis avant d’enregistrer votre endpoint dans Pinar Cloud, et n’enregistre que si au moins une capacité passe ; si aucune ne passe, rien n’est enregistré et la configuration précédente reste en place. « Tester la connexion » teste de nouveau l’endpoint enregistré, et seul le bouton cliqué affiche la progression.",
          title: "Votre propre endpoint est testé avant d’être enregistré",
        },
        "assistant-slow-models": {
          description:
            "L’assistant ne termine plus une réponse après 60 secondes fixes : il attend tant que le modèle continue de répondre et s’arrête après 1 minute sans aucune réponse, 3 minutes dans la même tentative ou 4 minutes au total et propose « Réessayer ». Après une erreur, « Consultation en cours… » ne reste plus dans la conversation. Le bouton de l’assistant dans l’en-tête n’est plus que l’icône, sans fond.",
          title: "L’assistant attend un modèle lent qui continue de répondre",
        },
      },
      summary:
        "Votre propre endpoint Pinar Cloud est testé avant d’être enregistré, et seul le bouton cliqué affiche la progression. L’assistant attend un modèle lent tant qu’il continue de répondre, n’affiche plus « Consultation en cours… » après une erreur, et le bouton de l’assistant dans l’en-tête n’est plus que l’icône.",
      title: "Endpoint personnel testé avant l’enregistrement et un assistant qui attend les modèles lents",
    },
    "v0.9.0": {
      title: "Votre propre endpoint d’IA dans Pinar Cloud",
      summary:
        "Les comptes Pro de Pinar Cloud peuvent enregistrer leur propre endpoint d’IA, les erreurs d’IA de l’assistant, de la reproduction et de la voix montrent désormais la cause avec un choix, les documents juridiques décrivent cet endpoint, avec une nouvelle acceptation pour Pinar Cloud, et le nombre de la barre latérale ne recouvre plus le bouton d’actions sur mobile.",
      changes: {
        "own-ai-endpoint": {
          title: "Votre propre endpoint dans Pinar Cloud (Pro)",
          description:
            "Dans Pinar Cloud, les comptes Pro peuvent enregistrer leur propre endpoint dans Paramètres → Assistant IA : une URL de base HTTPS, une clé API et des modèles optionnels de chat, Embeddings et transcription. Une fonction est servie par cet endpoint, sans crédits Pinar Cloud, quand sa capacité passe le test de connexion ; une fonction dont la capacité n’a pas passé continue d’utiliser les fournisseurs de Pinar, avec crédits, avec l’exception de la recherche dans vos pins d’une réponse servie par cet endpoint, qui utilise la vision et les Embeddings de l’endpoint quand ils passent, ou le texte seul quand ils ne passent pas. Quand l’endpoint échoue, l’assistant et les étapes rédigées de reproduction montrent la cause avec « Réessayer » et « Utiliser les crédits Pinar », et l’extension propose de renvoyer le même enregistrement vocal avec crédits.",
        },
        "own-endpoint-legal-update": {
          title: "Documents juridiques mis à jour pour votre propre endpoint",
          description:
            "La Politique de confidentialité, les Conditions d’utilisation et la page Service Providers and Subprocessors décrivent désormais votre propre endpoint d’IA : vous choisissez le fournisseur et contractez avec lui, son traitement suit les conditions entre vous et lui, et Pinar ne fait que lui transmettre vos requêtes. Le traitement a lieu là où ce fournisseur traite les données, ce qui peut être hors du Brésil. Le fournisseur de cet endpoint n’est pas un sous-traitant ultérieur de Pinar. Si vous utilisez Pinar Cloud, vous acceptez à nouveau les documents mis à jour.",
        },
        "sidebar-count-on-phones": {
          title: "Le nombre de la barre latérale ne recouvre plus le bouton d’actions sur mobile",
          description:
            "Sur mobile, le bouton d’actions (⋮) des lignes de la Boîte de réception et des collections dans la barre latérale du workspace est toujours visible, et le nombre de sessions se trouvait par-dessus. Le nombre se place maintenant à côté du bouton, et un nom long est coupé avant lui. Sur les écrans plus grands, rien ne change.",
        },
      },
    },
    "v0.8.1": {
      title: "La voix et les étapes rédigées fonctionnent de nouveau dans Pinar Cloud",
      summary:
        "Pinar Cloud transcrit de nouveau les commentaires vocaux et génère de nouveau les étapes de reproduction rédigées.",
      changes: {
        "cloud-voice-restored": {
          title: "La transcription vocale et Générer les étapes rédigées sont de retour",
          description:
            "Dans la version 0.8.0, Pinar Cloud ne proposait ni la transcription vocale ni Générer les étapes rédigées à cause d’une panne du serveur. Les deux fonctionnent de nouveau avec les mêmes crédits Pinar Cloud : la voix utilise 1 crédit jusqu’à 60 secondes et 2 de 61 à 120 secondes, et chaque génération d’étapes rédigées en utilise 1. L’app locale ne change pas.",
        },
      },
    },
    "v0.8.0": {
      title: "Un assistant pour vos captures",
      summary:
        "Un chat dans le workspace répond sur votre travail et l’organise après votre confirmation, une option de capture choisit la collection à votre place, chaque fonction IA de Pinar Cloud consomme des crédits et la Politique de confidentialité, les Conditions d’utilisation et la page Service Providers and Subprocessors ont été mises à jour, avec un consentement renouvelé pour Pinar Cloud.",
      changes: {
        "assistant": {
          title: "Interrogez l’assistant sur vos captures",
          description: "Un nouveau chat dans le workspace, dans l’application locale et dans Pinar Cloud, répond aux questions sur vos projets, collections, sessions, lots et épingles, y compris sur ce qui apparaît dans la capture d’écran d’une épingle. Il crée, renomme, déplace, supprime, commente, conclut et rouvre aussi des éléments, toujours sous forme de proposition : rien ne change avant votre confirmation, et certaines actions peuvent être annulées depuis la même carte. Dans l’application locale, il utilise l’IA configurée dans les Paramètres.",
        },
        "automatic-capture-destination": {
          title: "Pinar choisit la collection des nouvelles captures",
          description: "Activez « Choisir la collection automatiquement » dans Paramètres → Capture et Pinar range chaque nouvelle capture dans l’une de vos collections. En cas de doute, la capture va dans la Boîte de réception, et les captures d’un même lot restent ensemble. Les sessions classées ainsi affichent une marque ; déplacer la session corrige le choix et retire la marque. L’option a besoin d’une IA disponible. Tant que l’option reste activée sans IA disponible, les nouvelles captures vont dans la Boîte de réception ; pour choisir vous-même la destination, désactivez-la.",
        },
        "assistant-credits": {
          title: "Chaque fonction IA de Pinar Cloud consomme des crédits",
          description: "Dans Pinar Cloud, chaque appel d’IA se fait désormais dans une action facturée. L’assistant fait partie de Pro et utilise 3 crédits par message, et une réponse qui échoue les rend ; confirmer ou annuler une proposition ne coûte rien. Générer les étapes rédigées de reproduction utilise désormais 1 crédit par génération ; une génération qui échoue le rend, et sans solde la demande est refusée. Avec le choix automatique de la collection, chaque capture dont l’IA choisit la collection utilise 1 crédit, même quand la réponse est la Boîte de réception ; un choix en échec ou expiré le rend, et sans solde l’IA n’est pas appelée et la capture va dans la Boîte de réception. Reverser la même capture ne refait pas payer. L’indexation ne s’exécute plus en arrière-plan : les épingles sont indexées seulement pendant qu’un message est répondu par l’assistant, ce que ses 3 crédits couvrent déjà, et le choix automatique utilise l’index qui existe déjà.",
        },
        "legal-update": {
          title: "Documents juridiques mis à jour",
          description:
            "La Politique de confidentialité, les Conditions d’utilisation et la page Service Providers and Subprocessors ont été mises à jour. Elles décrivent désormais les fonctions IA de Pinar Cloud, qui accèdent aux fournisseurs d’IA par le Vercel AI Gateway, votre rôle de responsable de traitement des données de tiers dans votre contenu, Pinar agissant en qualité de sous-traitant, le fait que le service hébergé fonctionne sur des serveurs en Allemagne et les cookies utilisés par le service : Pinar n’utilise ni cookie publicitaire ni cookie d’analyse. Si vous utilisez Pinar Cloud, vous acceptez à nouveau les documents mis à jour.",
        },
      },
    },
    "v0.7.4": {
      title: "Pinar Cloud affiche le bon bouton dès le début",
      summary:
        "Lorsque vous êtes connecté à Pinar Cloud, l’en-tête du site n’affiche plus Se connecter avant de passer à Ouvrir l’app, et la carte Soutenez le développement Fair Source ne clignote plus pour les comptes Pro.",
      changes: {
        "signed-in-header": {
          title: "Plus de Se connecter qui clignote une fois connecté",
          description:
            "Pinar Cloud reconnaît désormais votre session pendant qu’il prépare la page : l’en-tête affiche Ouvrir l’app dès le premier instant, et la carte Soutenez le développement Fair Source reste masquée pour les comptes Pro au lieu d’apparaître puis de disparaître. Si votre session ne peut pas être vérifiée un instant, l’en-tête attend au lieu de proposer Se connecter, puis vérifie de nouveau peu après.",
        },
      },
    },
    "v0.7.3": {
      title: "Des mises à jour qui s’installent depuis le menu et une voix plus claire avec votre propre IA",
      summary:
        "Choisir une mise à jour dans le menu Pinar l’installe maintenant et rouvre Pinar. L’application locale vérifie votre modèle de transcription et explique pourquoi la voix échoue, et le centre d’aide couvre bien plus de Pinar.",
      changes: {
        "desktop-updates": {
          title: "Les mises à jour s’installent depuis le menu Pinar",
          description:
            "Choisir l’élément de mise à jour dans le menu Pinar installe maintenant la version téléchargée et rouvre Pinar, avec le serveur local redémarré sur celle-ci. Les versions précédentes se fermaient sans se mettre à jour : installez donc cette version une fois depuis la page de téléchargement ; ensuite, les mises à jour passent par le menu. Si une mise à jour ne peut pas démarrer, Pinar reste ouvert et le menu le signale.",
        },
        "local-voice-checks": {
          title: "La voix avec votre propre IA explique ce qui ne va pas",
          description:
            "Dans l’application locale, Tester la connexion et Enregistrer dans Paramètres → Assistant IA vérifient maintenant le modèle de transcription en plus du modèle principal et expliquent pourquoi la transcription échoue, par exemple une clé API qui n’est pas autorisée à transcrire l’audio. Les paramètres sont toujours enregistrés quand seule la transcription échoue, et un commentaire vocal qui échoue en mode local ne demande plus de connecter l’extension à Pinar Cloud.",
        },
        "help-center": {
          title: "Un centre d’aide plus complet",
          description:
            "Le centre d’aide couvre maintenant les mises à jour de l’application de bureau, les hooks de session des agents, la connexion des agents à l’application locale via MCP, les clés API pour agents, votre propre IA dans l’application locale, la collaboration sur les collections, le déplacement des données entre l’application locale et Pinar Cloud et les messages affichés quand une session ne peut pas se terminer. Plusieurs affirmations qui ne correspondaient plus à Pinar ont été corrigées.",
        },
      },
    },
    "v0.7.2": {
      title: "Pinar Cloud change d’hébergement",
      summary:
        "Le service cloud de Pinar fonctionne désormais sur un nouvel hébergement. Les comptes, captures, achats et crédits restent les mêmes, et vous n’avez rien à faire.",
      changes: {
        "cloud-hosting": {
          title: "Nouvel hébergement du service cloud",
          description:
            "Les captures partagées, la transcription vocale, les suggestions d’IA, les e-mails de connexion et les paiements fonctionnent désormais sur un nouvel hébergement. Pendant le transfert, les actions qui enregistrent des données peuvent être indisponibles quelques minutes.",
        },
      },
    },
    "v0.7.1": {
      title: "Une icône Pinar plus stable sous Windows",
      summary:
        "L’icône de la zone de notification Windows redémarre après une fermeture forcée, quitte plus vite, travaille moins en arrière-plan et se remplace avant que la croissance mémoire de son runtime ne ralentisse l’ordinateur.",
      changes: {
        "tray-reliability": {
          title: "L’icône démarre toujours et quitte plus vite",
          description:
            "Après une fermeture depuis le Gestionnaire des tâches, Pinar pouvait refuser de redémarrer tant qu’un fichier de verrou n’était pas supprimé à la main ; il reconnaît désormais que l’ancienne instance n’existe plus. Quitter depuis le menu n’attend plus les minuteries en arrière-plan, et l’icône ne reconstruit plus son menu ni ne relit le démarrage avec Windows toutes les deux secondes.",
        },
        "tray-memory-guard": {
          title: "Protection contre la croissance mémoire de l’icône",
          description:
            "Le runtime de bureau sous l’icône continue de réserver de la mémoire même au repos. En attendant un correctif en amont, l’icône vérifie sa propre mémoire toutes les cinq minutes et, au-delà de 2 Go, se remplace discrètement par une nouvelle instance. Le serveur local continue de tourner, sans interrompre les captures ni les agents.",
        },
      },
    },
    "v0.7.0": {
      title: "IA locale avec la voix, un chemin vers Pinar Cloud et une destination de capture plus claire",
      summary:
        "Pinar Local utilise à nouveau l’IA via votre propre endpoint compatible OpenAI, désormais avec des commentaires vocaux. Vous pouvez transférer votre travail local vers Pinar Cloud, choisir où arrivent les captures depuis un seul menu et comprendre pourquoi un code de connexion n’est pas arrivé.",
      changes: {
        "local-ai-voice": {
          title: "IA locale et BYOK avec commentaires vocaux",
          description:
            "Paramètres → IA dans Pinar Local connecte un serveur local ou votre propre fournisseur compatible OpenAI, avec la clé conservée dans le coffre du système. Avec un modèle de transcription, l’extension enregistre des commentaires vocaux en mode local et le serveur local les transcrit, en transformant éventuellement la transcription en commentaire et critères d’acceptation. Aucun crédit Pinar n’est utilisé.",
        },
        "local-to-cloud-import": {
          title: "Transférez votre travail local vers Pinar Cloud",
          description:
            "Paramètres → Données exporte les projets, collections, lots, sessions et captures d’écran de Pinar Local dans un seul fichier. Dans Pinar Cloud, la même section l’importe session par session, avec la progression et un bouton Annuler. Importer à nouveau le même fichier met à jour ce qui a déjà été importé au lieu de le dupliquer.",
        },
        "capture-destination-picker": {
          title: "Choisissez la destination des captures dans un seul menu",
          description:
            "L’application et les options de l’extension choisissent où arrivent les nouvelles captures avec un seul menu en cascade : d’abord le projet, puis la collection, avec recherche, icônes et le chemin choisi affiché dans le champ. Le choix reste synchronisé entre l’extension et le serveur.",
        },
        "sign-in-delivery-errors": {
          title: "Des erreurs claires quand un code ne peut pas être envoyé",
          description:
            "Quand l’e-mail de connexion ne peut pas être remis, Pinar l’indique désormais dans votre langue au lieu d’afficher qu’un code a été envoyé. La réponse est la même, que l’adresse ait un compte ou non.",
        },
        "windows-desktop": {
          title: "Pinar plus stable sous Windows",
          description:
            "L’application Windows démarre le serveur local depuis la zone de notification, respecte le démarrage avec Windows, installe les hooks de session des agents et n’ouvre plus de fenêtre PowerShell en lisant la clé d’IA.",
        },
      },
    },
    "v0.6.0": {
      title: "Gestion MCP complète, passation ciblée et dialogue d'épingles plus clair",
      summary:
        "Les agents peuvent désormais gérer projets, collections, lots, sessions, épingles et commentaires via MCP — en local sans compte, dans le Cloud avec des clés au périmètre défini. Par défaut, à la fin d'une session seules les épingles qui restent à traiter entrent dans la passation compacte, et le dialogue d'épingles du viewer se passe des onglets techniques.",
      changes: {
        "mcp-crud": {
          title: "Gestion complète des sessions et de l'organisation par MCP",
          description:
            "Les agents peuvent créer, lire, modifier et supprimer projets, collections, lots, sessions, épingles et commentaires d'épingles via MCP. Pinar Local propose ces opérations aux agents de la même machine, sans compte ni clé ; Pinar Cloud applique à chaque opération la permission et le périmètre de la clé.",
        },
        "focused-handoff": {
          title: "Passation ciblée, détail complet à portée de main",
          description:
            "Par défaut, à la fin d'une session, seules les épingles qui restent à traiter entrent dans la passation compacte, avec le contexte de la page pour agir sur elles ; le détail complet de la session reste accessible depuis les liens de la passation. Avec Prompt, on copie le texte ; avec Link, seulement le lien de session ; avec Off, rien n'est copié. Les notes d'épingles et les commentaires de la conversation restent modifiables, selon les mêmes règles du viewer en local et dans le Cloud.",
        },
        "viewer-technical-tabs-removed": {
          title: "Dialogue d'épingles sans les onglets techniques",
          description:
            "Le dialogue d'épingles du viewer n'offre plus les onglets techniques. Le contexte de l'épingle s'affiche désormais directement dans l'aperçu, et l'onglet de conversation s'ouvre en premier, regroupant commentaires, éléments de preuve et modifications.",
        },
      },
    },
    "v0.5.1": {
      title: "Accès des agents à Cloud et révision des pins clarifiée",
      summary:
        "Les comptes Pro peuvent fournir aux agents des clés Cloud limitées à un périmètre et utiliser des opérations MCP configurées manuellement. La visionneuse réunit les conversations et les actions de révision de chaque pin, avec des commandes de partage de liens plus claires.",
      changes: {
        "cloud-agent-access": {
          title: "Clés d’accès des agents limitées à un périmètre",
          description:
            "Les comptes Pinar Cloud Pro peuvent créer des clés personnelles pour les agents, avec un périmètre de ressource, une autorisation et une expiration, consulter leur état et leur dernière utilisation, puis les révoquer. Les clés dont l’autorisation inclut la lecture peuvent accéder au Markdown et aux images privés compris dans leur périmètre. Pinar Local ne délivre pas ces clés.",
        },
        "agent-mcp-operations": {
          title: "Opérations Pinar Cloud via MCP",
          description:
            "Un client MCP compatible peut utiliser les opérations Cloud après configuration manuelle de son point de terminaison HTTP et d’un en-tête Authorization: Bearer contenant une clé d’agent. Les outils disponibles lisent les données des projets, collections, sessions et lots dans le périmètre autorisé, organisent les ressources et publient ou révoquent explicitement des liens de partage si la clé possède l’autorisation requise au niveau du compte. OAuth, la découverte automatique, la suppression et la facturation ne sont pas inclus.",
        },
        "viewer-sharing-followups": {
          title: "Conversations des pins et commandes de partage clarifiées",
          description:
            "La visionneuse réunit la note d’origine du pin, les commentaires ultérieurs et les résultats d’agents dans sa conversation. Les personnes autorisées peuvent commenter et clôturer ou rouvrir une révision. Les vignettes des captures s’ouvrent dans une vue zoomable, avec des libellés de pins plus clairs et un avertissement de confidentialité si certaines zones n’ont pas été vérifiées. Les liens peuvent être publiés, copiés et révoqués ; la révocation groupée cible les liens directs de sessions sans révoquer ceux hérités d’un projet, d’une collection ou d’un lot.",
        },
      },
    },
    "v0.5.0": {
      title: "Relecteurs de collection et un espace plus calme",
      summary: "Un compte Pro peut inviter des relecteurs sur une collection. Le Cloud hébergé suit l’offre en cours de chaque compte. La visionneuse prépare Copier le prompt à l’ouverture de la session, et la liste de l’espace se met à jour avec moins de chargement en arrière-plan.",
      changes: {
        "cloud-offer-eligibility": {
          title: "L’éligibilité Cloud suit l’offre en cours",
          description: "L’application locale et un serveur auto-hébergé restent gratuits. Pinar Cloud hébergé suit l’offre en cours et l’éligibilité de ce compte : un nouveau compte peut recevoir une évaluation temporaire, et un compte antérieur peut conserver l’éligibilité qu’il a déjà. Il n’y a pas une seule échéance pour tous les comptes. Lorsque la page des forfaits propose une évaluation, il s’agit de 14 jours de Pinar Cloud, jusqu’à 250 Mo, sans carte bancaire. La transcription vocale reste un avantage Pro. Pendant une évaluation, les extensions de stockage et de crédits d’IA exigent Pro.",
        },
        "collection-reviewers": {
          title: "Invitez des relecteurs sur une collection",
          description: "Un compte Pro peut inviter quelqu’un par e-mail à consulter et relire une seule collection. L’invité se connecte et accepte dans l’application. Le propriétaire peut révoquer l’accès. Si le forfait Pro du propriétaire se termine, la collection reste dans la liste, mais la relecture est suspendue jusqu’au retour de Pro. L’invitation ne couvre pas les autres collections.",
        },
        "viewer-prompt-ready": {
          title: "Copier le prompt est prêt à l’ouverture de la visionneuse",
          description: "Ouvrir une session groupée prépare Copier le prompt en arrière-plan. Le bouton affiche Préparation du prompt… pendant le chargement et Impossible de préparer le prompt en cas d’échec. Copier le prompt reste l’action principale. Ouvrir le prompt *.md reste dans le menu de la session.",
        },
        "quieter-workspace-refresh": {
          title: "La liste de l’espace se met à jour moins souvent",
          description: "La liste des sessions cherche les changements externes environ toutes les 30 secondes, au lieu de toutes les quelques secondes. Revenir à l’onglet, ou créer, déplacer, supprimer ou partager, actualise tout de suite les lots et les liens de partage. Les sessions déjà partagées restent marquées entre ces actualisations.",
        },
      },
    },
    "v0.4.7": {
      title: "Connexion Cloud dans les réglages de l’extension",
      summary: "L’extension se connecte à Pinar Cloud avec un code envoyé à l’adresse e-mail d’un compte déjà créé sur le site. Les réglages sont regroupés dans Préférences et Capture.",
      changes: {
        "extension-cloud-account-settings": {
          title: "Connexion par e-mail et réglages clarifiés",
          description: "Créez d’abord un compte sur pinar.dev, puis demandez un code par e-mail dans les réglages du serveur distant de l’extension. L’acceptation des conditions reste sur le site. Préférences regroupe le stockage, la langue et le thème ; Capture regroupe la transmission à l’agent et la confidentialité.",
        },
      },
    },
    "v0.4.6": {
      title: "Connexion par e-mail et accès Pro clarifiés",
      summary: "La vérification par e-mail présente un avis juridique plus simple. Les comptes bénéficiant de Pro disposent des quotas normaux du forfait.",
      changes: {
        "sign-in-and-complimentary-pro": {
          title: "Vérification par e-mail et avantages Pro",
          description: "L’écran de connexion n’affiche plus la version des documents juridiques et présente l’action de changement d’e-mail avec un contour. Les comptes Pro offerts disposent du stockage et des crédits IA normaux du forfait.",
        },
      },
    },
    "v0.4.5": {
      title: "Pied de page et menu du compte plus clairs",
      summary: "Le pied de la page d’accueil suit son contenu. Le menu du compte affiche les actions de forfait et de facturation uniquement lorsqu’elles sont disponibles.",
      changes: {
        "landing-footer-and-account-menu": {
          title: "Moins d’espace vide sur la page d’accueil",
          description: "La carte de soutien et le pied de page suivent directement le contenu. Les comptes Free sans client Stripe peuvent consulter les forfaits ; les comptes sans facturation ne voient plus de lien de facturation indisponible.",
        },
      },
    },
    "v0.4.4": {
      title: "Comptes par e-mail et forfait annuel",
      summary: "Pinar Cloud Free commence désormais par une connexion par e-mail. Pro propose un seul tarif annuel, avec une rétention, un stockage et des modules complémentaires plus clairs.",
      changes: {
        "email-first-cloud": {
          title: "Connexion à Cloud par e-mail",
          description: "Créez un compte Free ou connectez-vous avec un code à six chiffres reçu par e-mail. Les domaines temporaires sont bloqués, les domaines personnalisés sont acceptés et l’extension ne génère plus de codes temporaires de connexion.",
        },
        "annual-only-pricing": {
          title: "Un seul forfait Pro annuel",
          description: "Les nouveaux abonnements Pro coûtent 99 R$ par an au Brésil ou 29 $US par an ailleurs. Les abonnements existants conservent leur tarif. La rétention Free sur Cloud passe à 30 jours ; Pro comprend 2 Go et 500 crédits IA initiaux. Les offres mensuelle et Founder sont retirées, et les mentions légales des tarifs figurent dans le pied de page.",
        },
      },
    },
    "v0.4.3": {
      title: "Version sans l’étiquette de lieu",
      summary: "Les réglages n’affichent que le numéro de version. L’adresse indique déjà si vous êtes sur le cloud ou sur cet ordinateur.",
      changes: {
        "version-without-runtime-badge": {
          title: "L’étiquette Cloud à côté de la version disparaît",
          description: "À propos ne répète plus Cloud ou Local à côté de la version. L’adresse du site indique déjà lequel des deux est utilisé.",
        },
      },
    },
    "v0.4.2": {
      title: "L’extension reste connectée",
      summary:
        "L’extension n’affiche plus Unauthorized lorsque le navigateur a aussi une session du site Pinar.",
      changes: {
        "extension-session-isolation": {
          title: "La connexion de l’extension est indépendante du site",
          description:
            "Le stockage distant utilise l’identifiant de l’extension. La session du site n’est utilisée que lorsque l’extension n’a pas envoyé le sien, donc une ancienne connexion au site ne bloque plus l’extension.",
        },
      },
    },
    "v0.4.1": {
      title: "Crédits IA durables et stockage adapté",
      summary:
        "Pro commence désormais avec un solde unique de 500 crédits IA Pinar Cloud et 2 Go de stockage cloud. Les extensions sont plus petites et plus claires, avec une validité de 12 mois sans renouvellement mensuel des crédits.",
      changes: {
        "sustainable-ai-credits": {
          title: "500 crédits IA Pinar Cloud initiaux",
          description:
            "La première souscription Pro accorde une seule fois 500 crédits IA Pinar Cloud. La transcription vocale utilise un crédit jusqu’à 60 secondes et deux crédits de 61 à 120 secondes ; les crédits supplémentaires sont vendus par lots de 500 valables 12 mois.",
        },
        "right-sized-storage": {
          title: "2 Go dans Pro, avec extensions de 1 Go et 5 Go",
          description:
            "Pro inclut 2 Go de stockage cloud. Les extensions disponibles sont désormais de 1 Go et 5 Go, cumulables et valables 12 mois, tandis que les achats antérieurs de 5 Go et 20 Go restent honorés.",
        },
        "storage-expiry-protection": {
          title: "Une suite claire après l’expiration du stockage",
          description:
            "Si l’utilisation dépasse le quota restant, les nouveaux envois sont suspendus à l’expiration. Le dépassement bénéficie de 30 jours de grâce et reste récupérable jusqu’au 90e jour avant de devenir éligible à un processus de nettoyage audité séparément.",
        },
      },
    },
    "v0.4.0": {
      title: "Capture continue, révision unifiée et IA sur chaque pin",
      summary:
        "Une session de capture vous suit désormais entre les pages et enregistre chaque capture d’écran et chaque pin dans un seul élément. La révision est unifiée dans le visualiseur, l’offre Founder est retirée et les pins gagnent structure, preuves techniques et actions IA.",
      changes: {
        "continuous-capture-session": {
          title: "Une session continue entre les pages",
          description:
            "Épinglez sur une page, continuez à naviguer et terminez une seule fois. Pinar capture chaque pin avant la navigation, conserve la numérotation entre les pages et enregistre tout le parcours dans une session, sans slots de lot.",
        },
        "unified-session-review": {
          title: "Réviser ensemble tous les écrans et pins",
          description:
            "Les sessions multipages s’ouvrent dans un seul visualiseur panoramique et zoomable avec toutes les annotations dans le panneau latéral. Tab révise la capture active, Échap masque la barre et les sessions enregistrées restent dans le visualiseur.",
        },
        "founder-retired": {
          title: "Offre Founder retirée",
          description:
            "Les nouveaux achats proposent uniquement Free et Pro. Puisqu’il n’existe aucun abonné Founder, la migration retire l’offre et s’arrête pour un traitement explicite si elle rencontre un compte, achat, octroi, capture ou réservation active Founder inattendu.",
        },
        "element-structure": {
          title: "Structure sur chaque pin d’élément",
          description:
            "Chaque pin d’élément stocke son arbre HTML, ses styles calculés non par défaut, ses polices, ses icônes et les éléments voisins. Le visualiseur l’affiche sous Structure, et elle voyage dans le bloc pinar-visual-context.",
        },
        "technical-evidence": {
          title: "Preuves techniques",
          description:
            "Les erreurs de console, les requêtes échouées et l’environnement observés pendant que vous épingliez sont listés avec le pin, classés Après interaction ou Même page. Rien n’est déduit et aucun crédit Pinar Cloud n’est dépensé.",
        },
        "pin-diagnosis": {
          title: "Diagnostiquer un pin dans Pinar Cloud (3 crédits)",
          description:
            "L’IA explique la cause probable du pin à partir de sa structure et propose un correctif CSS avec un niveau de confiance. Acceptez, modifiez ou rejetez-le ; seuls les diagnostics acceptés restent avec le pin.",
        },
        "save-as-component": {
          title: "Enregistrer un pin comme composant dans Pinar Cloud (10 crédits)",
          description:
            "Transformez un élément capturé en HTML + CSS, React + Tailwind ou Preact + htm, avec fichiers, dépendances, notes de fidélité, aperçu, téléchargement ZIP et StackBlitz.",
        },
        "step-recording": {
          title: "Enregistrer et organiser les étapes de reproduction",
          description:
            "Appuyez sur G sur la page pour enregistrer clics, saisie, défilement et navigation. Rouvrez Pinar, épinglez et copiez pour joindre la chronologie ; G à nouveau l’abandonne. Le visualiseur transforme l’enregistrement en étapes rédigées concises pour votre agent local.",
        },
        "collection-design-system": {
          title: "Design system d’une collection dans Pinar Cloud (15 crédits)",
          description:
            "Extrayez les couleurs, la typographie, les espacements, les rayons et les ombres partagés par les pins d’une collection. Exportez en variables CSS, thème Tailwind, tokens W3C ou DESIGN.md.",
        },
        "windows-tray-icon": {
          title: "Icône Windows nette dans la barre des tâches",
          description:
            "L’icône de la zone de notification est rendue à la taille demandée par l’échelle de l’écran, elle n’est donc plus floue à 125 %, 150 % ou 200 %.",
        },
      },
    },
    "v0.3.6": {
      title: "La vérification de mise à jour du menu est visible",
      summary:
        "L’app de la barre de menu affiche Recherche de mises à jour, À jour ou Échec de la vérification, chacun avec un compte à rebours de 10 secondes avant de revenir à Rechercher des mises à jour.",
      changes: {
        "tray-update-status": {
          title: "État de la vérification dans le menu",
          description:
            "Rechercher des mises à jour affiche Recherche de mises à jour pendant le contrôle. Si vous êtes à jour, il affiche À jour (10s). En cas d’échec, Échec de la vérification (10s). Les deux comptent à rebours puis reviennent à Rechercher des mises à jour. Un clic pendant le compte relance la vérification.",
        },
      },
    },
    "v0.3.5": {
      title: "Onglet Compte, paiement unique Founder seulement, copie plus tôt",
      summary:
        "L’onglet Compte de l’extension est une bande de code sur une ligne. Le plan unique est uniquement Founder. La capture copie les commentaires dès qu’ils sont prêts, et Alt+Enter fonctionne comme Ctrl+Enter.",
      changes: {
        "account-tab-options": {
          title: "Bande de code dans Compte",
          description:
            "Les installations Free génèrent un code temporaire dans une rangée d’icônes, avec le compte à rebours sous le champ. Les comptes payants affichent e-mail et plan ; Se déconnecter est outline ; Gérer l’abonnement uniquement sur Pro.",
        },
        "lifetime-folded-into-founder": {
          title: "Lifetime est Founder",
          description:
            "Le plan de paiement unique est uniquement Pinar Founder. Le checkout accepte encore l’ancien metadata lifetime_founder. Il n’y a plus de libellé, d’env ni d’alias de Price Lifetime.",
        },
        "capture-copy-sooner": {
          title: "Copier avant d’enregistrer la capture",
          description:
            "Ctrl+Enter, Command+Enter ou Alt+Enter copie d’abord commentaires et localisateurs, pendant que l’assistant enregistre encore la capture. La progression ne reste plus à 80 % une fois le collage déjà prêt.",
        },
      },
    },
    "v0.3.4": {
      title: "Politiques acceptées en continuant",
      summary:
        "Payer sur Plans ou vérifier le code du compte accepte les Conditions, la Politique de confidentialité et l’Utilisation acceptable en vigueur. Il n’y a plus de dialogue supplémentaire.",
      changes: {
        "checkout-policy-acceptance": {
          title: "Payer, c’est accepter",
          description:
            "Démarrer un checkout payant sur Plans enregistre les Conditions, la Politique de confidentialité et l’Utilisation acceptable en vigueur. Le dialogue supplémentaire disparaît.",
        },
        "sign-in-policy-acceptance": {
          title: "Se connecter, c’est accepter",
          description:
            "Vérifier le code e-mail du compte enregistre les mêmes politiques en vigueur. L’étape d’acceptation supplémentaire disparaît. Le Free distant accepte toujours dans les options de l’extension.",
        },
      },
    },
    "v0.3.3": {
      title: "Menu de compte local et Free sans IA",
      summary:
        "L’espace de travail local utilise le même popover de compte que Free. La page d’accueil est dans ce menu, et Free n’inclut plus de crédits ni de résumés IA.",
      changes: {
        "local-account-menu": {
          title: "Menu de compte local",
          description:
            "Le pied de l’espace de travail local ouvre désormais le même popover de compte que Free. La page d’accueil est dans le menu. Se déconnecter disparaît en local, car il n’y a pas de session cloud à quitter.",
        },
        "free-without-ai": {
          title: "Free sans IA",
          description:
            "Free n’accorde plus de crédits IA et n’affiche plus le résumé IA. Les résumés restent sur Pro, Founder et Lifetime. Les plans et l’aide reflètent cette limite.",
        },
      },
    },
    "v0.3.2": {
      title: "Installateur Windows complet",
      summary:
        "Le téléchargement Windows est désormais le ZIP Setup complet. Extrayez-le et lancez Pinar-Setup.exe à côté du dossier .installer.",
      changes: {
        "windows-setup-zip": {
          title: "ZIP Setup Windows complet",
          description:
            "GitHub Releases publie désormais win-x64-Pinar-Setup.zip, avec Pinar-Setup.exe et le payload .installer. L’exe de 1,2 Mo n’est plus listé, car il n’installe rien tout seul.",
        },
        "windows-help-links": {
          title: "Liens d’installation Windows",
          description:
            "L’aide et les Options téléchargent le ZIP. Après extraction, gardez le dossier .installer à côté de Pinar-Setup.exe, puis passez SmartScreen si Windows l’affiche.",
        },
      },
    },
    "v0.3.1": {
      title: "Application Windows et couvertures d’aide uniques",
      summary:
        "Lancez Pinar depuis la zone de notification Windows, téléchargez l’installateur Setup et ouvrez des articles d’aide avec chacun sa couverture.",
      changes: {
        "windows-desktop-app": {
          title: "Application de bureau Windows",
          description:
            "Pinar propose désormais une application de barre d’état Windows. Téléchargez win-x64-Pinar-Setup.exe, lancez l’installateur et démarrez l’assistant local depuis la zone de notification — le même flux de capture locale que sur macOS.",
        },
        "unique-help-covers": {
          title: "Couvertures d’aide uniques",
          description:
            "Chacun des 27 articles d’aide a désormais sa propre image de couverture, afin que les guides d’installation, de première capture, de raccourcis et de facturation ne partagent plus la même capture.",
        },
        "windows-first-run-help": {
          title: "Aide au premier lancement Windows",
          description:
            "Le guide d’installation explique désormais comment poursuivre après le blocage SmartScreen au premier lancement : ouvrez « Plus d’infos », puis choisissez « Exécuter quand même ».",
        },
      },
    },
    "v0.3.0": {
      title: "Un espace de travail et une capture plus clairs",
      summary: "Organisez des collections grandissantes, réglez Pinar depuis un seul espace et révisez chaque capture avec des indications visuelles et une aide plus claires.",
      changes: {
        "workspace-organization": { title: "Organisation de l’espace de travail", description: "Les collections imbriquées prennent en charge de grandes bibliothèques avec une hiérarchie plus claire, une navigation redimensionnable, des contrôles compacts et le contexte de collection dans la vue globale." },
        "global-settings": { title: "Réglages globaux", description: "Un espace dédié regroupe les préférences générales, de capture, de confidentialité, d’interface, de thème et de détail de copie dans une expérience cohérente." },
        "capture-feedback": { title: "Retours de capture plus clairs", description: "Les dimensions de sélection, le focus du commentaire, les aperçus, les zones masquées et la progression de l’enregistrement rendent la capture plus fluide et prévisible." },
        "help-center": { title: "Centre d’aide amélioré", description: "Les guides d’installation et de première capture sont plus courts et clairs, les images s’ouvrent avec zoom et les longs articles indiquent la section visible." },
      },
    },
    "v0.2.0": {
      title: "Lots de captures et préférences synchronisées",
      summary:
        "Regroupez des captures de plusieurs pages en un seul prompt, gardez toutes les préférences sur le serveur et utilisez Pinar en sept langues de bout en bout.",
      changes: {
        "capture-batches": {
          title: "Lots de captures",
          description:
            "Appuyez sur Alt+Maj+B pour regrouper les prochaines captures ; appuyez à nouveau pour terminer et les copier en un seul prompt. Les lots vivent dans un dossier de la barre latérale, et Alt+Maj+X ou le menu de l’icône en ferme un sans copier.",
        },
        "server-preferences": {
          title: "Préférences sur le serveur",
          description:
            "Destination des captures, copie du lot, forme du handoff, clés d’URL masquées et langue vivent sur le serveur et restent synchronisées avec l’extension. Les Réglages gagnent des sections Capture, Handoff et Confidentialité.",
        },
        "localized-everywhere": {
          title: "Sept langues partout",
          description:
            "La barre d’outils, le menu de l’icône et le prompt remis à l’agent suivent la langue choisie, avec l’espace de travail et les Options.",
        },
        "progress-toolbar": {
          title: "Progression dans la barre",
          description:
            "Cmd+Entrée transforme la barre en barre de progression - enregistrement, terminé ou erreur - et l’obturateur de la capture ne dure plus que deux images. Fermer un lot signale son résultat par une notification.",
        },
        "about-and-versioning": {
          title: "À propos et une seule version",
          description:
            "Réglages > À propos montre ce qu’est Pinar, sa version et les notes de version. Une seule version du produit régit l’app, le site et les tags, et les builds de production ne partent que d’un tag de release.",
        },
      },
    },
    "v0.1.5": {
      title: "Lancement fiable à la connexion",
      summary:
        "Pinar.app conserve désormais la configuration de connexion macOS existante sans recharger l’agent inutilement.",
      changes: {
        "idempotent-login-setup": {
          title: "Configuration de connexion idempotente",
          description:
            "La barre de menus vérifie si son LaunchAgent existe déjà avant de le configurer, ce qui évite un second lancement RunAtLoad.",
        },
        "preference-preserved": {
          title: "Préférence conservée",
          description:
            "La préférence enregistrée Ouvrir à la connexion reste intacte, sans cycle unload/reload au démarrage normal.",
        },
      },
    },
    "v0.1.4": {
      title: "Démarrage sérialisé de la barre de menus macOS",
      summary:
        "Des hooks d’agents concurrents ne peuvent plus créer d’instances Pinar.app en double ni de tuiles fantômes dans le Dock.",
      changes: {
        "single-app-instance": {
          title: "Instance unique de l’app",
          description:
            "Un verrou PID atomique laisse la barre de menus en cours d’exécution conserver la propriété, tandis qu’un lancement en double se termine proprement.",
        },
        "coordinated-hooks": {
          title: "Hooks coordonnés",
          description:
            "Les hooks de session et l’installateur sérialisent désormais le démarrage de la barre de menus et attendent qu’elle soit prête, au lieu de se concurrencer.",
        },
      },
    },
    "v0.1.3": {
      title: "Flux de compte et de capture iframe plus nets",
      summary:
        "La gestion de compte, le ciblage d’iframe, la déduplication des envois, la navigation publique et la protection contre les lancements multiples ont été peaufinés ensemble.",
      changes: {
        "nested-iframe-locators": {
          title: "Localisateurs d’iframes imbriquées",
          description:
            "Les chemins DOM capturés conservent désormais chaque frontière de cadre, ce qui permet de localiser plus précisément les pins dans des iframes imbriquées.",
        },
        "single-flight-uploads": {
          title: "Envois à vol unique",
          description:
            "Les demandes de capture répétées partagent un seul envoi en cours, ce qui évite les sessions en double et les courses d’upload.",
        },
        "account-clarity": {
          title: "Compte plus lisible",
          description:
            "L’écran de compte de l’extension rend désormais l’état du plan, du stockage, de la facturation et du consentement juridique plus facile à comprendre et à gérer.",
        },
        "duplicate-launch-guard": {
          title: "Garde contre les lancements en double",
          description:
            "Les hooks de session d’agent détectent une barre de menus macOS déjà en cours d’exécution avant d’essayer d’ouvrir une autre instance.",
        },
      },
    },
    "v0.1.2": {
      title: "Pinar.app pour macOS",
      summary:
        "L’expérience Pinar locale est passée dans une application native de barre de menus, avec un helper intégré, le contrôle de la connexion et des mises à jour via GitHub.",
      changes: {
        "native-menu-bar-app": {
          title: "Application native de barre de menus",
          description:
            "Ouvrez le workspace, démarrez ou arrêtez le serveur local, inspectez son port actif et gérez Ouvrir à la connexion depuis Pinar.app.",
        },
        "bundled-local-helper": {
          title: "Helper local intégré",
          description:
            "L’application crée le répertoire Pinar local, lance le helper et enregistre les hooks d’agents d’IA pris en charge, sans installer de démon séparé.",
        },
        "automatic-updates": {
          title: "Mises à jour automatiques",
          description:
            "L’application vérifie les artefacts signés publiés via GitHub Releases et refuse les rétrogradations accidentelles.",
        },
        "unified-macos-installer": {
          title: "Installateur macOS unifié",
          description:
            "L’installateur public télécharge, installe et lance désormais Pinar.app comme produit local pris en charge sur macOS.",
        },
      },
    },
    "v0.1.1": {
      title: "Capture visuelle, workspace cloud et Founder",
      summary:
        "La première version produit étiquetée a relié les annotations du navigateur aux workspaces locaux et cloud, aux transferts vers les agents d’IA, au partage, aux plans et aux contrôles de confidentialité.",
      changes: {
        "element-and-area-capture": {
          title: "Capture d’élément et de zone",
          description:
            "Épinglez un ou plusieurs éléments DOM ou des zones libres, rédigez des commentaires, capturez des screenshots et copiez un paquet structuré depuis Chrome.",
        },
        "local-helper-and-agent-hooks": {
          title: "Helper local et hooks d’agents",
          description:
            "Un helper en loopback stocke les screenshots et l’historique, tandis que les hooks de session installés préparent les agents de code pris en charge à recevoir le contexte Pinar.",
        },
        "cloud-workspace-and-sharing": {
          title: "Workspace cloud et partage",
          description:
            "Les comptes sans mot de passe, les projets, les collections imbriquées, les visualiseurs de capture et les liens non listés de session, de projet et de collection sont arrivés ensemble.",
        },
        "plans-ai-and-storage": {
          title: "Plans, IA et stockage",
          description:
            "Les accès Free, Pro et Founder limité ont introduit la rétention cloud, les quotas de stockage, les résumés IA, les abonnements et les packs optionnels de crédits ou de stockage.",
        },
        "privacy-and-legal-controls": {
          title: "Contrôles de confidentialité et juridiques",
          description:
            "La rédaction des champs sensibles, les masques manuels, le consentement versionné et les politiques de service publiées ont établi la frontière de sécurité du cloud.",
        },
      },
    },
  },
} satisfies ReleaseLocale;

export default locale;
